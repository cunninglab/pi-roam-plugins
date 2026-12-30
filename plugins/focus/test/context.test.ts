import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { ContextToolsKind } from "@earendil-works/pi-roam/v1/context";
import { ids, owner } from "@earendil-works/pi-roam/v1/testing";
import { answer, bash, call, capture, ctx, lab, names, script, tools, until } from "./lab.ts";

const note = `// @focus\nreturn {keep:'retain this'}`;

test("replace with selected text in model order, then recall authorized originals", async (t) => {
	const { h, ask, conversation, bodies } = await lab(t);
	await ask(
		"north OMIT south",
		script(`store('old','red velvet'); return 'high-volume result'`),
		script(`// @options: {"timeout_ms":5000}
// @focus
const q=await tools.pi__context__tools__read({mode:'range',from:1});
const parts=q.entries.find(e=>e.role==='user').text.split(' OMIT ');
return {keep:[parts[1],parts[0]].join('+')}`),
		answer("finished"),
	);
	assert.match(bodies[2]!, /south\+north/);
	assert.doesNotMatch(bodies[2]!, /OMIT|high-volume result|red velvet/);
	await h.restart(ctx);
	await ask(
		"recall",
		script(`return load('old')`),
		script(`// @focus
const q=await tools.pi__context__tools__read({mode:'tail'});
return {keep:q.entries.find(e=>e.role==='user').text+' '+load('old')}`),
		answer("ok"),
	);
	assert.match(bodies.at(-1)!, /north OMIT south red velvet/);
	const raw = await (await conversation()).entries({}, 100, undefined, ctx);
	assert.equal(raw.items.filter((e) => e.kind === "pi.reset").length, 2);
	assert.ok(!JSON.stringify(raw).includes("[ctx~"));
});

test("fail closed on ambiguous, invalid, truncated, conflicting or failed drafts; ordinary output has no authority", async (t) => {
	const { h, ask, conversation, bodies } = await lab(t);
	const invalid = [
		`return {keep:'accidental'}`,
		`// @focus\nreturn {keep:'   '}`,
		`// @focus\nreturn {keep:2}`,
		`// @focus\nreturn '{"keep":"bad","keep":"worse"}'`,
		`// @focus\nreturn {keep:'extra',role:'system'}`,
		`// @focus\ntext('another');return {keep:'ok'}`,
		`// @options: {"max_output_tokens":100}\n// @focus\nreturn {keep:'x'.repeat(500)}`,
		`// @focus\ntext({keep:'bad'});throw Error('failure')`,
	];
	await ask(
		"unchanged",
		...invalid.map(script),
		tools(call("codemode", { code: note }), call("codemode", { code: note })),
		answer("ok"),
	);
	assert.deepEqual(
		h.results().map((r) => r.isError),
		[false, ...invalid.slice(1).map(() => true), true, true],
	);
	assert.ok(bodies.every((b) => b.includes("unchanged")));
	assert.equal((await (await conversation()).context(ctx)).head, undefined);
});

test("reject undeclared calls and honor narrower conversation tools including native handoff", async (t) => {
	const { ask, folder, h, bodies, conversation } = await lab(t);
	await ask(
		"try",
		tools(call("write", { path: "bad", content: "oops" })),
		script(`return (await tools.bash({command:'printf yes'})).output`),
		answer("ok"),
	);
	assert.equal(existsSync(join(folder, "bad")), false);
	assert.ok(h.results()[0]?.isError);
	assert.match(h.results()[1]!.text, /yes/);
	const c = await conversation();
	const agent = await c.agent(ctx);
	await c.configure({ tools: agent.tools.filter((t) => t.name === "codemode") }, ctx);
	await ask("restricted", script(note), script(`return await tools.bash({command:'touch bad'})`), answer("done"));
	assert.deepEqual(names(bodies.at(-1)!), ["codemode"]);
	assert.ok(
		h
			.results()
			.slice(-2)
			.every((r) => r.isError),
	);
	assert.equal(existsSync(join(folder, "bad")), false);
	assert.equal((await c.context(ctx)).head, undefined);
});

test("stale concurrent summary cannot win a checkpoint; queued new input arrives exactly once", async (t) => {
	const { ask, conversation, h, bodies } = await lab(t);
	const c = await conversation();
	await c.configure({ compaction: { keepRecentTokens: 1 } }, ctx);
	await ask("before checkpoint", bash("echo GONE"), answer("old answer"));
	const ready = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	const stale = capture(bodies, answer("GONE stale summary"));
	h.respond([
		async (...args) => {
			const reply = await stale(...args);
			ready.resolve();
			await finish.promise;
			return reply;
		},
	]);
	const durable = (await h.harness(ctx)).durable;
	const id = await c.compact(undefined, ctx);
	await ready.promise;
	const edit = capture(bodies, script(note));
	h.respond([
		async (...args) => {
			const r = await edit(...args);
			await c.submit({ type: "input", content: "NEW_MESSAGE", whenBusy: "steer" }, ctx);
			return r;
		},
		capture(bodies, answer("ok")),
	]);
	try {
		assert.equal((await h.ask("edit now", ctx)).status, "done");
	} finally {
		finish.resolve();
	}
	const done = await durable.waitForTask(id, ctx);
	assert.equal(done.state.outcome.status, "completed");
	if (done.state.outcome.status !== "completed") throw Error("not completed");
	const submitted = done.state.outcome.result.submissionId;
	assert.ok(submitted);
	const status = await (await durable.submission(submitted, ctx))?.status(ctx);
	assert.ok(status?.status === "unanswered" && status.reason === "stale");
	await ask("still here", answer("yes"));
	for (const b of bodies.slice(-2)) {
		assert.equal(b.match(/NEW_MESSAGE/g)?.length, 1);
		assert.match(b, /retain this/);
		assert.doesNotMatch(b, /GONE/);
	}
});

test("compaction uses the new view, not the discarded turn", async (t) => {
	const { ask, h, conversation, bodies } = await lab(t);
	const c = await conversation();
	await c.configure({ compaction: { keepRecentTokens: 1 } }, ctx);
	await ask("ORIGINAL", bash("echo DISCARDED"), script(note), bash("echo KEPT"), answer("old"));
	const start = bodies.length;
	h.respond([capture(bodies, answer("compressed retained notes"))]);
	const result = await (await h.harness(ctx)).durable.waitForTask(await c.compact(undefined, ctx), ctx);
	assert.equal(result.state.outcome.status, "completed");
	await h.restart(ctx);
	await ask("resume", answer("ok"));
	assert.equal(bodies.length, start + 2);
	assert.deepEqual(names(bodies[start]!), []);
	assert.match(bodies[start]!, /retain this/);
	assert.match(bodies[start + 1]!, /compressed retained notes/);
	assert.deepEqual(names(bodies[start + 1]!), ["bash", "codemode"]);
	for (const b of bodies.slice(start)) assert.doesNotMatch(b, /ORIGINAL|DISCARDED/);
});

for (const via of ["switch", "allowlist"])
	test(`revoke handoff via ${via} during an in-flight script`, async (t) => {
		const { ask, folder, conversation, h, places, server, workspace, bodies } = await lab(t);
		const id = places.find((p) => p.kind === ContextToolsKind.name)?.thing;
		assert.ok(id);
		const client = await server.client(await owner(server, ctx), ctx);
		const inFlight = ask(
			"continue",
			script(`// @focus
await tools.bash({command:'touch running; until test -f go; do sleep .03; done',timeout:10});
return {keep:'unexpected reset'}`),
			answer("ok"),
		);
		await until(() => existsSync(join(folder, "running")));
		try {
			if (via === "allowlist") {
				const current = await conversation();
				await current.configure(
					{ tools: (await current.agent(ctx)).tools.filter((t) => t.name !== "handoff") },
					ctx,
				);
			} else
				await client.root(async (c) => {
					const ref = await c.get(ContextToolsKind.contract, {
						workspace,
						thing: ids.thing(id, ContextToolsKind),
					});
					assert.ok(ref.switchTool);
					await ref.switchTool({ tool: "handoff", on: false }, c);
				}, ctx);
		} finally {
			await writeFile(join(folder, "go"), "");
		}
		await inFlight;
		assert.match(bodies.at(-1)!, /Context unchanged/);
		assert.ok(h.results()[0]!.isError, h.results()[0]!.text);
		assert.equal((await (await conversation()).context(ctx)).head, undefined);
	});
