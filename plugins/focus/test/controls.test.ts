import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { answer, bash, call, capture, ctx, lab, names, script, tools } from "./lab.ts";

test("an ephemeral request replacement loses to summarization", async (t) => {
	const { ask, conversation, bodies, h } = await lab(t, false, "transient");
	const c = await conversation();
	await c.configure({ compaction: { keepRecentTokens: 1 } }, ctx);
	await ask("start", bash(`printf 'RE'; printf SURFACE`), answer("ok"));
	assert.doesNotMatch(bodies[1]!, /RESURFACE/);
	h.respond([capture(bodies, answer("RESURFACE in summary"))]);
	const task = await c.compact(undefined, ctx);
	const result = await (await h.harness(ctx)).durable.waitForTask(task, ctx);
	assert.equal(result.state.outcome.status, "completed");
	assert.match(bodies[2]!, /RESURFACE/);
	await ask("continue", answer("ok"));
	assert.match(bodies[3]!, /RESURFACE in summary/);
});

test("native modelTools narrows declarations and execution but no autonomous handoff", async (t) => {
	const { ask, h, conversation, folder, bodies } = await lab(t, false);
	const c = await conversation();
	const agent = await c.agent(ctx);
	await c.configure({ modelTools: agent.tools.filter((a) => a.name === "bash" || a.name === "codemode") }, ctx);
	await ask(
		"original message",
		tools(call("write", { path: "bad", content: "text" })),
		script(`return await tools.handoff({text:'cannot call'})`),
		answer("ok"),
	);
	assert.equal(existsSync(join(folder, "bad")), false);
	assert.equal(h.results().length, 2);
	assert.ok(h.results().every((r) => r.isError));
	for (const b of bodies) {
		assert.deepEqual(names(b), ["bash", "codemode"]);
		assert.match(b, /original message/);
		assert.ok(!b.includes("[ctx~"));
	}
});

test("auto compaction is the host backstop and reads only the new context", async (t) => {
	const { ask, conversation, bodies } = await lab(t);
	const c = await conversation();
	await ask("LOST", script(`// @focus\nreturn {keep:'only this'}`), answer("recent"));
	await c.configure(
		{ compaction: { enabled: true, keepRecentTokens: 1, reserveTokens: 127999, backgroundTokens: 0 } },
		ctx,
	);
	await ask("after", answer("compressed"), answer("ok"));
	assert.deepEqual(names(bodies[2]!), []);
	assert.match(bodies[2]!, /only this/);
	assert.doesNotMatch(bodies[2]!, /LOST/);
	assert.match(bodies[3]!, /compressed/);
	assert.doesNotMatch(bodies[3]!, /LOST/);
	assert.deepEqual(names(bodies[3]!), ["bash", "codemode"]);
});

test("an unchanged turn preserves the prefix until the previous tail, including paired results", async (t) => {
	const { ask, bodies } = await lab(t);
	await ask(
		`prefix ${"A".repeat(4096)}`,
		tools(call("bash", { command: "echo alpha" }), call("bash", { command: "echo beta" })),
		script(`return 'gamma'`),
		answer("finish"),
	);
	await ask("and next", answer("ok"));
	const inputs = bodies.map((b) => JSON.parse(b).input);
	const lengths: number[] = [];
	for (const [i, input] of inputs.entries()) {
		const bytes = JSON.stringify(input);
		assert.equal(bytes.match(/\[ctx~/g)?.length, 1);
		assert.match(JSON.stringify(input.at(-1)), /\[ctx~/);
		if (i > 0) {
			const prev = JSON.stringify(inputs[i - 1]);
			const until = prev.indexOf("[ctx~");
			let k = 0;
			while (k < prev.length && prev[k] === bytes[k]) k++;
			lengths.push(k);
			assert.ok(k >= until - 80, `prefix ${k} vs meter at ${until}`);
			assert.deepEqual(input.slice(0, inputs[i - 1].length - 1), inputs[i - 1].slice(0, -1));
			assert.deepEqual(JSON.parse(bodies[i]!).tools, JSON.parse(bodies[0]!).tools);
		}
	}
	assert.match(bodies[2]!, /alpha/);
	assert.match(bodies[2]!, /beta/);
	t.diagnostic(`Common prefix in successive serialized input arrays, UTF-16 units: ${lengths}`);
});

test("native ContextEdit persists, but cannot invalidate an in-flight summary", async (t) => {
	const { ask, conversation, bodies, h } = await lab(t, false);
	const c = await conversation();
	await c.configure({ compaction: { keepRecentTokens: 1 } }, ctx);
	await ask("first", bash(`printf 'RE'; printf SURFACE`), answer("old answer"));
	const target = (await c.context(ctx)).entries.find((e) => e.model?.[0]?.role === "toolResult");
	const message = target?.model?.[0];
	assert.ok(target && message?.role === "toolResult");
	const ready = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const old = capture(bodies, answer("RESURFACE in summary"));
	h.respond([
		async (...args) => {
			const r = await old(...args);
			ready.resolve();
			await release.promise;
			return r;
		},
	]);
	const id = await c.compact(undefined, ctx);
	try {
		await ready.promise;
		assert.match(bodies.at(-1)!, /RESURFACE/);
		const change = await c.submit(
			{
				type: "write",
				entry: {
					kind: "lab.edit",
					edits: [{ action: "replace", target: target.id, messages: [{ ...message, content: [] }] }],
				},
			},
			ctx,
		);
		assert.equal((await change.wait(ctx)).status, "done");
		assert.doesNotMatch(JSON.stringify((await c.context(ctx)).messages), /RESURFACE/);
	} finally {
		release.resolve();
	}
	const done = await (await h.harness(ctx)).durable.waitForTask(id, ctx);
	assert.equal(done.state.outcome.status, "completed");
	await ask("resume", answer("ok"));
	assert.match(bodies.at(-1)!, /RESURFACE in summary/);
});

for (const enabled of [false, true])
	test(`${enabled ? "Focus" : "native"}: schema requires a direct reply and warming requires an exact prefix`, async (t) => {
		const { h, conversation, bodies } = await lab(t, enabled, "subagents");
		const c = await conversation();
		const first = capture(
			bodies,
			script(
				`return await tools.pi__subagents__tools__spawn({name:'child',task:'send reply',once:true,tools:[],schema:{type:'object',properties:{value:{type:'string'}},required:['value']}})`,
			),
		);
		let replayable = false;
		h.respond([
			async (...args) => {
				const current = (await c.context(ctx)).messages;
				replayable = args[0].messages.every((m, i) => isDeepStrictEqual(current[i], m));
				return first(...args);
			},
			capture(bodies, tools(call("reply", { value: "ack" }))),
			capture(bodies, answer("finished")),
		]);
		assert.equal((await h.ask("start", ctx)).status, "done");
		assert.equal(replayable, !enabled);
		assert.deepEqual(names(bodies[1]!), ["reply"]);
		assert.match(h.results()[0]!.text, /"result":\{"value":"ack"\}/);
	});

test("Responses grammar serializes a custom Code Mode call and its paired output", async (t) => {
	const { h, bodies } = await lab(t);
	h.respond([capture(bodies, script(`return 'check'`), true), capture(bodies, answer("ok"), true)]);
	assert.equal((await h.ask("grammar", ctx)).status, "done");
	assert.equal(bodies.length, 2);
	for (const body of bodies) assert.deepEqual(names(body), ["bash", "codemode"]);
	assert.match(bodies[1]!, /"type":"custom_tool_call"/);
	assert.match(bodies[1]!, /"type":"custom_tool_call_output"/);
});
