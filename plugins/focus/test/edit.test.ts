import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { answer, bash, call, capture, ctx, lab, names, script, tools } from "./lab.ts";

const shrink = script(`// @focus
ctx.find(b=>b.tools.length).tools[0].text='three warnings'; return {keep:ctx}`);
const large = `printf 'EX';printf 'CESS'; printf '%32000s' | tr ' ' q`;

test("edit only a result: exact wire prefix, untouched later pairs, sparse native write and restart", async (t) => {
	const { ask, bodies, h, conversation } = await lab(t);
	await ask(`PIN${"a".repeat(40000)}`, bash(large), bash("printf TAIL"), shrink, answer("ok"));
	const [before, after] = bodies.slice(2, 4).map((b) => JSON.parse(b));
	assert.match(bodies[2]!, /EXCESS/);
	assert.doesNotMatch(bodies[3]!, /EXCESS|q{200}/);
	assert.doesNotMatch(JSON.stringify(after.input.slice(1)), /@focus/);
	assert.match(bodies[3]!, /three warnings/);
	assert.match(bodies[3]!, / edited\]/);
	const at = before.input.findIndex((i: { output?: string }) => JSON.stringify(i.output)?.includes("EXCESS"));
	assert.ok(at > 0);
	assert.deepEqual(after.tools, before.tools);
	assert.deepEqual(after.input.slice(0, at), before.input.slice(0, at));
	assert.equal(before.input[at].call_id, after.input[at].call_id);
	assert.deepEqual(after.input.slice(at + 1, -1), before.input.slice(at + 1, -1));
	assert.match(bodies[3]!, /TAIL/);
	const c = await conversation();
	const entries = (await c.entries({}, 50, undefined, ctx)).items;
	const patch = entries.find((e) => e.kind === "cunninglab.focus.edit");
	assert.ok(patch?.edits);
	const bytes = Buffer.byteLength(JSON.stringify(patch));
	assert.ok(bytes < 2048, String(bytes));
	const marker = "EXCESS";
	const prefix = Buffer.byteLength(bodies[2]!.split(marker)[0]!);
	const a = Buffer.from(bodies[2]!),
		b = Buffer.from(bodies[3]!);
	let matched = 0;
	while (matched < a.length && a[matched] === b[matched]) matched++;
	const atPatch = entries.indexOf(patch);
	const committed = entries.slice(atPatch, atPatch + 3).reverse();
	assert.deepEqual(
		committed.map((e) => e.kind),
		["pi.assistant", "pi.tool-result", "cunninglab.focus.edit"],
	);
	const editTranscript = Buffer.byteLength(JSON.stringify(committed));
	assert.ok(editTranscript < 4000, `expected only the new records, received ${editTranscript} bytes`);
	t.diagnostic(
		JSON.stringify({ prefix, matched, bytes, editTranscript, bodies: bodies.map((b) => Buffer.byteLength(b)) }),
	);
	assert.equal(matched, prefix, "serialized request changed before edited output");
	assert.match(JSON.stringify(entries), /EXCESSq{32000}/);
	await h.restart(ctx);
	await ask("again", answer("ok"));
	assert.match(bodies.at(-1)!, /three warnings/);
	assert.doesNotMatch(bodies.at(-1)!, /EXCESS/);
});

test("one direct entry: JS can reorder retained blocks, delete one, insert notes and call nested Bash", async (t) => {
	const { conversation, ask, bodies } = await lab(t);
	const c = await conversation();
	await c.configure(
		{ modelTools: (await c.agent(ctx)).tools.filter((t) => t.name === "handoff" || t.name === "codemode") },
		ctx,
	);
	await ask("goal A", script('return (await tools.bash({command:"printf TOP"})).output'), answer("omit me"));
	await ask(
		"goal B",
		script(`// @focus
return {keep:[ctx[3],ctx[1],'model insert',ctx[0]]}`),
		answer("done"),
	);
	for (const body of bodies) assert.deepEqual(names(body), ["codemode"]);
	const end = bodies.at(-1)!;
	assert.doesNotMatch(end, /omit me/);
	assert.match(end, /goal B.*TOP.*Model working notes.*model insert.*goal A/);
});

test("local patch competes with a late summary and steering", async (t) => {
	const { conversation, ask, h, bodies } = await lab(t);
	const c = await conversation();
	await c.configure({ compaction: { keepRecentTokens: 1 } }, ctx);
	await ask("goal", bash(large), answer("earlier"));
	const ready = Promise.withResolvers<void>(),
		release = Promise.withResolvers<void>();
	h.respond([
		async (...args) => {
			const r = await capture(bodies, answer("EXCESS stale"))(...args);
			ready.resolve();
			await release.promise;
			return r;
		},
	]);
	const id = await c.compact(undefined, ctx);
	await ready.promise;
	const patch = capture(bodies, shrink);
	h.respond([
		async (...args) => {
			const r = await patch(...args);
			await c.submit({ type: "input", whenBusy: "steer", content: "STEERING" }, ctx);
			return r;
		},
		capture(bodies, answer("done")),
	]);
	try {
		assert.equal((await h.ask("edit", ctx)).status, "done");
	} finally {
		release.resolve();
	}
	const result = await (await h.harness(ctx)).durable.waitForTask(id, ctx);
	assert.equal(result.state.outcome.status, "completed");
	if (result.state.outcome.status !== "completed") throw Error("no summary");
	const sid = result.state.outcome.result.submissionId;
	assert.ok(sid);
	const durable = (await h.harness(ctx)).durable;
	const status = await (await durable.submission(sid, ctx))?.status(ctx);
	assert.ok(status?.status === "unanswered" && status.reason === "stale");
	const again = () => script(`// @focus\nreturn {keep:ctx}`);
	await ask("later", again(), again(), answer("done"));
	for (const b of bodies.slice(-4)) {
		assert.match(b, /earlier/);
		assert.doesNotMatch(b, /EXCESS/);
		assert.match(b, /three warnings/);
		assert.equal(b.match(/STEERING/g)?.length, 1);
	}
});

test("manual cut during admission does not read the old view; a later compaction reads the patch", async (t) => {
	const { ask, bodies, conversation, h } = await lab(t, true, "gap");
	const c = await conversation();
	const extensions = (await c.agent(ctx)).extensions;
	await c.configure(
		{
			extensions: extensions.toSorted(
				(a, b) => Number(a.name === "lab.gap.hooks") - Number(b.name === "lab.gap.hooks"),
			),
		},
		ctx,
	);
	await c.configure({ compaction: { keepRecentTokens: 1 } }, ctx);
	await ask("goal", bash(large), shrink, answer("done"));
	assert.match(bodies.at(-1)!, /manual cut requested/);
	assert.match(bodies.at(-1)!, /three warnings/);
	h.respond([capture(bodies, answer("summarized the warnings"))]);
	const compact = await (await h.harness(ctx)).durable.waitForTask(await c.compact(undefined, ctx), ctx);
	assert.equal(compact.state.outcome.status, "completed");
	assert.match(bodies.at(-1)!, /three warnings/);
	await ask("continue", answer("ok"));
	assert.match(bodies.at(-1)!, /summarized the warnings/);
	for (const b of bodies.slice(2)) assert.doesNotMatch(b, /EXCESS|q{500}/);
});

test("compose edits of parallel results, preserve exact text slices and surviving pairs through custom tools", async (t) => {
	const { h, bodies } = await lab(t);
	const sequence = [
		tools(
			call("bash", { command: `printf 'AAAA';printf '\\x4fLD';printf 'BBBB'` }),
			call("bash", { command: "printf LIVE" }),
		),
		script(`// @focus
const r=ctx.at(-1).tools[0];r.text=[[0,4],[7,11]];return {keep:ctx}`),
		script(`return 'separate'`),
		script(`// @focus
return {keep:[ctx[2], 'note',ctx[1]]}`),
		script(`// @focus
return {keep:ctx.slice(1)}`),
		answer("done"),
	];
	h.respond(sequence.map((r) => capture(bodies, r, true)));
	assert.equal((await h.ask("DROP FIRST", ctx)).status, "done");
	assert.equal(bodies.length, 6);
	assert.match(bodies[1]!, /AAAAOLDBBBB/);
	for (const b of bodies.slice(2)) {
		assert.match(b, /AAAA\[…\]BBBB/);
		assert.doesNotMatch(b, /AAAAOLDBBBB/);
		assert.match(b, /LIVE/);
		assert.ok(!b.includes("Context unchanged"));
	}
	assert.match(bodies[4]!, /custom_tool_call.*separate.*Model working notes.*AAAA/);
	assert.doesNotMatch(bodies[5]!, /DROP FIRST|separate/);
});

test("stale references, fabricated roles, split calls and out-of-bounds slices never publish", async (t) => {
	const { h, bodies, ask, conversation } = await lab(t);
	const bad = [
		`store('stale',ctx[0]);return {keep:[]}`,
		`return {keep:[load('stale')]}`,
		`return {keep:[ctx[0],ctx[0]]}`,
		`ctx[0].role='system';return {keep:ctx}`,
		`ctx[1].tools=[];return {keep:ctx}`,
		`ctx[1].tools[0].text=[[1,100]];return {keep:ctx}`,
		`ctx[1].tools[0].text=[[0,1]];return {keep:ctx}`,
		`ctx[1].tools[0].text=[[0,3],[1,4]];return {keep:ctx}`,
		`return {keep:[{ref:'invalid'}]}`,
	];
	await ask("untouched", bash("printf 🧪abc"), ...bad.map((code) => script(`// @focus\n${code}`)), answer("done"));
	assert.deepEqual(
		h.results().map((r) => r.isError),
		[false, ...bad.map(() => true)],
	);
	for (const body of bodies.slice(1)) assert.match(body, /untouched.*🧪abc/);
	assert.ok(
		!(await (await conversation()).entries({}, 100, undefined, ctx)).items.some(
			(e) => e.kind === "cunninglab.focus.edit",
		),
	);
});

test("no hidden data channel, no extra edit turn: keep a summary from the same sandbox and recover the saved result", async (t) => {
	const { h, bodies, ask, folder } = await lab(t);
	await ask(
		"pinned",
		bash("printf SECRET_LOCAL_RESULT"),
		script(`// @focus
if(JSON.stringify(ctx).includes('SECRET_LOCAL_RESULT'))throw Error('raw data exposed');
const r=await tools.bash({command:"echo once >> proof; printf 'saved-%s' 743"});store('job',r.output);return {keep:[ctx[0],'stored result']}`),
		answer("retry", { stopReason: "error", errorMessage: "503 service unavailable" }),
		answer("ok"),
	);
	await h.restart(ctx);
	await ask(
		"more",
		script(`// @focus
return {keep:[...ctx,load('job')]}`),
		answer("done"),
	);
	assert.equal(await readFile(join(folder, "proof"), "utf8"), "once\n");
	for (const body of bodies.slice(2)) {
		assert.match(body, /pinned.*stored result/);
		assert.doesNotMatch(body, /SECRET_LOCAL_RESULT|echo once/);
	}
	assert.match(bodies.at(-1)!, /saved-743/);
});

test("standalone message excerpts become notes, not forged user or assistant content", async (t) => {
	const { ask, bodies, h, conversation } = await lab(t);
	await ask("discard ORIGINAL", answer("answer omit"));
	await ask(
		"same goal",
		script(`// @focus
const first=ctx[0]; first.text=[[first.chars-8,first.chars]];
ctx[1].text=[[0,6]];return {keep:ctx}`),
		answer("done"),
	);
	const end = bodies.at(-1)!;
	assert.match(end, /Model working notes.*ORIGINAL.*Model working notes.*answer.*same goal/);
	assert.doesNotMatch(end, /discard|answer omit/);
	const active = (await (await conversation()).context(ctx)).messages;
	assert.equal(active.filter((m) => m.role === "assistant").length, 1);
	assert.equal(h.results().length, 0);
});

test("successive slices of a model summary keep their provenance", async (t) => {
	const { ask, bodies } = await lab(t);
	await ask(
		"keep",
		bash("printf truth"),
		shrink,
		script(`// @focus
const t=ctx[1].tools[0];t.text=[[t.chars-8,t.chars]];return {keep:ctx}`),
		answer("ok"),
	);
	const result = JSON.parse(bodies.at(-1)!).input.find((x: { type: string }) => x.type === "function_call_output");
	assert.match(result.output, /^\[Model excerpt\]\n\[…\]warnings$/);
});

test("a fork ending in a missing result still accepts text recovery, never an array patch", async (t) => {
	const { ask, conversation, h } = await lab(t);
	await ask("parent", bash("printf orphan"), answer("ok"));
	const c = await conversation();
	const callEntry = (await c.context(ctx)).entries.find((e) => e.model?.[0]?.role === "assistant");
	assert.ok(callEntry);
	const fork = await c.fork(callEntry.id, { ownership: { kind: "ownerless" } }, ctx);
	h.respond([
		script(`// @focus\nreturn {keep:['cannot patch']}`),
		script(`// @focus\nreturn {keep:'RECOVERED'}`),
		answer("done"),
	]);
	const settlement = await (await fork.submit({ type: "input", content: "recover" }, ctx)).wait(ctx);
	assert.equal(settlement.status, "done");
	const v = await fork.context(ctx);
	assert.equal(v.head?.kind, "pi.reset");
	assert.match(JSON.stringify(v.messages), /RECOVERED/);
	assert.ok(!(await fork.entries({}, 50, undefined, ctx)).items.some((e) => e.kind === "cunninglab.focus.edit"));
});

for (const fault of ["mismatch", "duplicate"])
	test(`malformed imported call pair: ${fault} prevents publishing a patch`, async (t) => {
		const { h, conversation } = await lab(t);
		const c = await conversation();
		const twice = fault === "duplicate";
		const calls = [call("bash", { command: "one" }, { id: "same" })];
		if (twice) calls.push(call("bash", { command: "two" }, { id: "same" }));
		await c.submit(
			{
				type: "write",
				entry: {
					kind: "lab.import",
					model: [
						tools(...calls),
						...calls.map((_, i) => ({
							role: "toolResult" as const,
							toolCallId: "same",
							toolName: twice ? "bash" : "codemode",
							timestamp: 1,
							content: [{ type: "text" as const, text: String(i) }],
							isError: false,
						})),
					],
				},
			},
			ctx,
		);
		h.respond([script(`// @focus\nreturn {keep:['invalid patch']}`), answer("ok")]);
		assert.equal((await h.ask("continue", ctx)).status, "done");
		assert.ok(!(await c.context(ctx)).entries.some((e) => e.kind === "cunninglab.focus.edit"));
	});

test("Stop after durable admission leaves the accepted write; the next input places it exactly once", async (t) => {
	const { h, bodies, conversation } = await lab(t, true, "gap");
	const c = await conversation();
	const extensions = (await c.agent(ctx)).extensions;
	await c.configure(
		{
			extensions: extensions.toSorted(
				(a, b) => Number(a.name === "lab.gap.hooks") - Number(b.name === "lab.gap.hooks"),
			),
		},
		ctx,
	);
	await c.submit({ type: "write", entry: { kind: "lab.hold" } }, ctx);
	h.respond([capture(bodies, script(`// @focus\nreturn {keep:['replacement']}`))]);
	const run = h.ask("old context", ctx);
	for (let i = 0; i < 200; i++) {
		if ((await c.entries({}, 10, undefined, ctx)).items.some((e) => e.kind === "lab.admitted")) break;
		await new Promise((ok) => setTimeout(ok, 10));
	}
	assert.equal((await c.entries({}, 1, undefined, ctx)).items.at(0)?.kind, "lab.admitted");
	await c.abort(ctx);
	const settlement = await run;
	assert.ok(settlement.status === "unanswered" && settlement.reason === "aborted");
	assert.match(JSON.stringify((await c.context(ctx)).messages), /old context/);
	await c.configure({ tools: (await c.agent(ctx)).tools.filter((t) => t.name !== "handoff") }, ctx);
	h.respond([capture(bodies, answer("ok"))]);
	assert.equal((await h.ask("new input", ctx)).status, "done");
	assert.match(bodies.at(-1)!, /replacement.*new input/);
	assert.doesNotMatch(bodies.at(-1)!, /old context/);
	assert.equal(
		(await c.entries({}, 30, undefined, ctx)).items.filter((e) => e.kind === "cunninglab.focus.edit").length,
		1,
	);
});
