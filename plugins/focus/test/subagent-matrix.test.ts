import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import type { FauxResponseFactory } from "@earendil-works/pi-roam/v1/worker";
import { answer, bash, call, capture, ctx, lab, names, script, tools, until } from "./lab.ts";

const main = ["bash", "codemode"];
const schema = { type: "object", properties: { value: { type: "string" } }, required: ["value"] };
const spawn = (options: object) =>
	script(
		`return await tools.pi__subagents__tools__spawn(${JSON.stringify({ name: "child", task: "inspect fixture", once: true, ...options })})`,
	);
const read = () => call("read", { path: "fixture" });
const write = () => call("write", { path: "forbidden", content: "bad" });
const handoff = () => call("handoff", { text: "unwanted reset" });

function wire(bodies: string[], expected: string[]) {
	assert.ok(bodies.length);
	for (const body of bodies) assert.deepEqual(names(body), expected);
}

function scriptResult(result: { text: string; isError: boolean }): unknown {
	assert.equal(result.isError, false);
	const output = result.text.split("Output:\n")[1];
	assert.ok(output, result.text);
	return JSON.parse(output);
}

for (const denied of [
	read(),
	call("edit", { path: "fixture", edits: [{ oldText: "original", newText: "changed" }] }),
	write(),
	handoff(),
])
	test(`main declares only bash and codemode and rejects direct ${denied.name}`, async (t) => {
		const { ask, bodies, h, folder } = await lab(t, true, "subagents");
		const fixture = join(folder, "fixture");
		await writeFile(fixture, "original secret-proof-76");
		await ask("retain goal", tools(denied), answer("done"));
		wire(bodies, main);
		const result = h.results()[0];
		assert.ok(result?.isError);
		assert.match(result.text, /Direct calls are limited to bash and codemode\./);
		assert.match(bodies[1]!, /retain goal/);
		assert.doesNotMatch(bodies[1]!, /secret-proof-76/);
		assert.equal(await readFile(fixture, "utf8"), "original secret-proof-76");
		assert.ok(!existsSync(join(folder, "forbidden")));
	});

test("explicit handoff never resets a child, even with a direct grant", async (t) => {
	const { ask, bodies } = await lab(t, true, "subagents");
	await ask(
		"delegate",
		spawn({ tools: ["handoff"], task: "keep this child objective" }),
		tools(handoff()),
		answer("finished"),
		answer("done"),
	);
	wire([bodies[0]!, bodies[3]!], main);
	wire(bodies.slice(1, 3), ["codemode"]);
	assert.match(bodies[2]!, /keep this child objective/);
	assert.match(bodies[2]!, /\[error\]/);
});

for (const { label, options, expected } of [
	{ label: "empty", options: { tools: [], schema }, expected: ["reply"] },
	{ label: "omitted", options: { schema }, expected: [...main, "reply"] },
])
	test(`schema with ${label} tools returns a structured reply`, async (t) => {
		const { ask, bodies, h } = await lab(t, true, "subagents");
		await ask("structured", spawn(options), tools(call("reply", { value: "verified" })), answer("done"));
		wire([bodies[1]!], expected);
		wire([bodies[0]!, bodies[2]!], main);
		assert.partialDeepStrictEqual(scriptResult(h.results()[0]!), { result: { value: "verified" } });
	});

test("explicit read works but neither bash nor write can mutate the folder", async (t) => {
	const { ask, folder, bodies } = await lab(t, true, "subagents");
	await writeFile(join(folder, "fixture"), "direct-proof-42");
	await ask(
		"review",
		spawn({ tools: ["read"] }),
		tools(read()),
		tools(call("bash", { command: "touch forbidden-bash" }), write()),
		script(`const attempts = await Promise.allSettled([
			(async () => tools.bash({command:'touch forbidden-bash'}))(),
			(async () => tools.write({path:'forbidden',content:'bad'}))()
		]); return attempts.map(a => a.status).join('/')`),
		answer("reviewed"),
		answer("done"),
	);
	wire([bodies[0]!, bodies[5]!], main);
	wire(bodies.slice(1, 5), ["codemode", "read"]);
	assert.match(bodies[2]!, /direct-proof-42/);
	assert.match(bodies[3]!, /\[error\] Tool bash is not available/);
	assert.match(bodies[3]!, /\[error\] Tool write is not available/);
	assert.match(bodies[4]!, /rejected\/rejected/);
	for (const path of ["forbidden-bash", "forbidden"]) assert.ok(!existsSync(join(folder, path)));
});

test("omitted tools inherit Focus, not every installed tool", async (t) => {
	const { ask, folder, bodies } = await lab(t, true, "subagents");
	await ask("delegate", spawn({}), tools(write()), answer("finished"), answer("done"));
	wire(bodies, main);
	assert.match(bodies[2]!, /Direct calls are limited to bash and codemode\./);
	assert.ok(!existsSync(join(folder, "forbidden")));
});

test("explicit read and write grants allow both direct calls", async (t) => {
	const { ask, folder, bodies } = await lab(t, true, "subagents");
	await ask(
		"delegate",
		spawn({ tools: ["read", "write"] }),
		tools(call("write", { path: "fixture", content: "approved" })),
		tools(read()),
		answer("finished"),
		answer("done"),
	);
	wire([bodies[0]!, bodies[4]!], main);
	wire(bodies.slice(1, 4), ["codemode", "read", "write"]);
	assert.equal(await readFile(join(folder, "fixture"), "utf8"), "approved");
	assert.doesNotMatch(bodies[3]!, /\[error\]/);
});

test("concurrent one-shot workers return both results and write disjoint files", async (t) => {
	const { h, bodies, folder } = await lab(t, true, "subagents");
	const started = new Set<string>();
	const respond: FauxResponseFactory = async (...args) => {
		const input = args[0].messages;
		const task = JSON.stringify(input.filter((m) => m.role === "user"));
		const id = task.match(/implement-([AB])/)?.[1];
		assert.ok(id, task);
		const finished = input.some((m) => m.role === "toolResult");
		// Neither worker can write until both have requested their first generation.
		if (!finished) {
			started.add(id);
			await until(() => started.size === 2);
		}
		return capture(
			bodies,
			finished
				? answer(`completed-${id}`)
				: tools(call("write", { path: `module${id}.ts`, content: `export const ${id} = true;\n` })),
		)(...args);
	};
	h.respond([
		capture(
			bodies,
			script(`return await Promise.all([
		tools.pi__subagents__tools__spawn({name:'alpha',task:'implement-A',once:true,tools:['write']}),
		tools.pi__subagents__tools__spawn({name:'beta',task:'implement-B',once:true,tools:['write']})
	])`),
		),
		respond,
		respond,
		respond,
		respond,
		capture(bodies, answer("done")),
	]);
	assert.equal((await h.ask("fan out", ctx)).status, "done");
	wire([bodies[0]!, bodies[5]!], main);
	wire(bodies.slice(1, 5), ["codemode", "write"]);
	assert.deepEqual(scriptResult(h.results()[0]!), [{ text: "completed-A" }, { text: "completed-B" }]);
	for (const id of ["A", "B"])
		assert.equal(await readFile(join(folder, `module${id}.ts`), "utf8"), `export const ${id} = true;\n`);
});

test("persistent child receives follow-up, answers, stops and archives", async (t) => {
	const { h, bodies, ask } = await lab(t, true, "subagents");
	const open = await h.harness(ctx);
	// Non-waiting spawn lets the main and child requests arrive in either order.
	const respond: FauxResponseFactory = async (...args) => {
		const users = args[0].messages.filter((m) => m.role === "user");
		return capture(
			bodies,
			answer(JSON.stringify(users).includes("first inspection") ? "initial finding" : "waiting"),
		)(...args);
	};
	h.respond([
		capture(
			bodies,
			script(`return await tools.pi__subagents__tools__spawn({name:'reviewer',task:'first inspection'})`),
		),
		respond,
		respond,
		respond,
	]);
	assert.equal((await h.ask("collaborate", ctx)).status, "done");
	await until(() => bodies.some((b) => b.includes("initial finding")) && !open.active.value);
	const followUp = bodies.length;
	await ask(
		"follow up",
		script(`const name='reviewer';
	const sent=await tools.pi__subagents__tools__send({to:name,message:'second inspection',wait:true});
	const latest=await tools.pi__subagents__tools__answer({name});
	const stop=await tools.pi__subagents__tools__stop({name,archive:true});
	const list=await tools.pi__subagents__tools__list({archived:true});
	return {sent,latest,stop,archived:list.agents.find(a=>a.name===name)?.archived}`),
		answer("revised finding"),
		answer("done"),
	);
	assert.partialDeepStrictEqual(scriptResult(h.results().at(-1)!), {
		sent: { text: "revised finding" },
		latest: { text: "revised finding" },
		stop: { stopped: true },
		archived: true,
	});
	assert.match(bodies[followUp]!, /initial finding/);
	assert.match(bodies[followUp + 1]!, /initial finding/);
	assert.match(bodies[followUp + 1]!, /second inspection/);
	wire(bodies, main);
});

test("codemode image(await tools.read(...)) delivers native PNG content", async (t) => {
	const { ask, bodies, folder, conversation } = await lab(t, true, "subagents");
	const png = Buffer.from(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
		"base64",
	);
	await writeFile(join(folder, "badge.png"), png);
	await ask("inspect badge", script(`image(await tools.read({ path: "badge.png" }));`), answer("done"));
	wire(bodies, main);
	const result = (await (await conversation()).context(ctx)).messages.find((m) => m.role === "toolResult");
	assert.ok(result && !result.isError, JSON.stringify(result));
	const image = result.content.find((block) => block.type === "image");
	assert.equal(image?.mimeType, "image/png", JSON.stringify(result));
	assert.equal(image?.data, png.toString("base64"));
});

test("@focus removes bulk, keeps goal and receipt and runs next step exactly once", async (t) => {
	const { ask, bodies, folder } = await lab(t, true, "subagents");
	await ask(
		"preserve this objective",
		bash(`echo step1 >> effects; seq 100 | awk '{print "STALE-" $1}'; printf 'receipt-%s' 57`),
		script(`// @focus
	ctx.flatMap(b=>b.tools).at(-1).text='receipt-57';
	const r=await tools.bash({command:'echo step2 >> effects; printf next-; printf result'});
	return {keep:[...ctx,r.output]}`),
		answer("done"),
	);
	wire(bodies, main);
	assert.match(bodies[1]!, /STALE-100/);
	assert.match(bodies[1]!, /receipt-57/);
	assert.doesNotMatch(bodies[2]!, /STALE-100/);
	for (const value of ["preserve this objective", "receipt-57", "next-result"]) assert.ok(bodies[2]!.includes(value));
	assert.equal(await readFile(join(folder, "effects"), "utf8"), "step1\nstep2\n");
});
