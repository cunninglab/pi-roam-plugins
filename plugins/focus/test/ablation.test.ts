import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { answer, bash, call, capture, ctx, lab, names, root, script, tools } from "./lab.ts";

async function without(t: TestContext, cut: string, substitute: string, fixture?: "gap") {
	const dir = await mkdtemp(join(tmpdir(), "focus-ablation-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	for (const file of ["plugin.json", "plugin.ts", "meter.ts", "view.ts"])
		await copyFile(join(root, file), join(dir, file));
	const original = await readFile(join(root, "worker.ts"), "utf8");
	assert.equal(original.split(cut).length, 2, `expected one mutation site: ${cut}`);
	await writeFile(join(dir, "worker.ts"), original.replace(cut, substitute));
	return lab(t, dir, fixture);
}

const draft = `return {keep:'selected'}`;
const edit = `// @focus\n${draft}`;

test("without declaration filter: extra tools on the wire", async (t) => {
	const { ask, bodies } = await without(t, "declarations(message, direct)", "message");
	await ask("start", answer("ok"));
	assert.ok(names(bodies[0]!).includes("handoff"));
});
test("without dispatch gate: undeclared top-level write succeeds", async (t) => {
	const { ask, bodies, folder } = await without(t, "if (!directFor(api)(call))", "if (false)");
	await ask("start", tools(call("write", { path: "surprise", content: "yes" })), answer("ok"));
	assert.deepEqual(names(bodies[0]!), ["bash", "codemode"]);
	assert.ok(existsSync(join(folder, "surprise")));
});
test("without handoff: the output only appends", async (t) => {
	const { ask, bodies } = await without(t, "if (!editing(call) || result.isError)", "if (true)");
	await ask("still present", script(edit), answer("ok"));
	assert.match(bodies[1]!, /still present/);
	assert.match(bodies[1]!, /selected/);
});
test("without opt-in: ordinary output replaces context", async (t) => {
	const { ask, bodies } = await without(
		t,
		"if (!editing(call) || result.isError)",
		"if (result.isError || call.parent)",
	);
	await ask("unintended loss", script(draft), answer("ok"));
	assert.doesNotMatch(bodies[1]!, /unintended loss/);
});
test("without exclusive edit: second handoff silently wins", async (t) => {
	const { ask, bodies } = await without(t, "live?.tools?.length !== 1", "false");
	await ask(
		"original goal",
		tools(call("codemode", { code: edit }), call("codemode", { code: edit.replace("selected", "second") })),
		answer("ok"),
	);
	assert.doesNotMatch(bodies[1]!, /original goal|selected/);
	assert.match(bodies[1]!, /second/);
});
test("without meter: the ledger exists but is not visible", async (t) => {
	const { ask, bodies, conversation } = await without(t, "beforeRequest: metered", "beforeRequest: () => undefined");
	await ask("original goal", script(edit), answer("ok"));
	const c = await conversation();
	assert.ok(
		(await c.entries({}, 50, undefined, ctx)).items.some((e) =>
			e.model?.some((m) => m.role === "assistant" && m.usage.totalTokens > 0),
		),
	);
	assert.doesNotMatch(bodies[1]!, /original goal|\[ctx~/);
});

test("without the numeric fence an older summary undoes a successful local edit", async (t) => {
	const { ask, bodies, h, conversation } = await without(
		t,
		"entry: entry(plan, result, now, fence)",
		"entry: entry(plan, result, now, false)",
	);
	const c = await conversation();
	await c.configure({ compaction: { keepRecentTokens: 1 } }, ctx);
	await ask("start", bash("echo WILL_RETURN"), answer("old"));
	const ready = Promise.withResolvers<void>(),
		release = Promise.withResolvers<void>();
	h.respond([
		async (...args) => {
			const r = await capture(bodies, answer("WILL_RETURN resurrected"))(...args);
			ready.resolve();
			await release.promise;
			return r;
		},
	]);
	const id = await c.compact(undefined, ctx);
	await ready.promise;
	try {
		await ask("edit", script(`// @focus\nreturn {keep:[ctx[0]]}`), answer("done"));
		assert.doesNotMatch(bodies.at(-1)!, /WILL_RETURN/);
	} finally {
		release.resolve();
	}
	await (await h.harness(ctx)).durable.waitForTask(id, ctx);
	await ask("next", answer("ok"));
	assert.match(bodies.at(-1)!, /WILL_RETURN resurrected/);
});

test("without the pending-edit check a summary can read pre-edit results between admission and placement", async (t) => {
	const { ask, bodies, conversation } = await without(
		t,
		"async beforeCompact(_, api, context) {",
		"async beforeCompact(_, api, context) { return;",
		"gap",
	);
	const c = await conversation();
	const extensions = (await c.agent(ctx)).extensions;
	await c.configure(
		{
			extensions: extensions.toSorted(
				(a, b) => Number(a.name === "lab.gap.hooks") - Number(b.name === "lab.gap.hooks"),
			),
			compaction: { keepRecentTokens: 1 },
		},
		ctx,
	);
	await ask(
		"start",
		bash("echo LEAKED"),
		script(`// @focus\nreturn {keep:[ctx[0]]}`),
		answer("LEAKED summary"),
		answer("done"),
	);
	assert.match(bodies[2]!, /LEAKED/);
	assert.deepEqual(names(bodies[2]!), []);
	assert.match(bodies[3]!, /manual cut requested/);
	assert.match(bodies[3]!, /LEAKED summary/);
});

test("without the adjacent edit check a second model-issued call repeats the hidden effect", async (t) => {
	const { ask, folder } = await without(t, "repeatsPreviousEdit(items, call.parent.callId, command)", "false");
	const plan = () =>
		script(`// @focus
 const r=await tools.bash({command:'echo plan >> effects; printf result'});
 return {keep:[...ctx,r.output]}`);
	await ask("only one plan", plan(), plan(), answer("done"));
	assert.equal(await readFile(join(folder, "effects"), "utf8"), "plan\nplan\n");
});
