import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { UsageDoc } from "@earendil-works/pi-roam/v1/worker";
import { answer, bash, ctx, lab, names, script } from "./lab.ts";

const marker = "FORGET_THIS_OUTPUT";
const launch = `umask 077
(
 (echo start >> effects
 for i in {1..600}; do test -f release && break; sleep .05; done
 test -f release || exit 90
 printf 'payload-%s\\n' 4815
 echo finish >> effects
 exit 17)
 echo $? > rc.tmp; mv rc.tmp rc
) </dev/null > job.log 2>&1 &
echo $! > pid
printf 'FORGET_%s\\n' THIS_OUTPUT
printf 'x%.0s' {1..32000}`;
const edit = `// @focus
return {keep:'job.log pid rc release effects; never relaunch; read exit status'};`;
const side = `kill -0 "$(cat pid)" && test ! -e release && echo side >> effects && echo 'still working'`;
const collect = `touch release
for i in {1..100}; do test -f rc && break; sleep .05; done
cat job.log; echo status=$(cat rc)`;

async function replay(t: TestContext, enabled: boolean, change = edit) {
	const { h, bodies, folder, conversation, ask } = await lab(t, enabled, "price");
	await ask(
		"launch once",
		bash(launch),
		script(change),
		answer("busy", { stopReason: "error", errorMessage: "503 service unavailable" }),
		bash(side),
		answer("waiting"),
	);
	const firstPhase = (await (await conversation()).entries({}, 100, undefined, ctx)).items;
	const failed = firstPhase.filter((e) => e.model?.[0]?.role === "assistant" && e.model[0].stopReason === "error");
	assert.equal(failed.length, 1, "injected retry");
	const focus = h.sections().get("focus") ?? "";
	await h.restart(ctx);
	await ask("retrieve it", bash(collect), answer("complete"));
	const current = await conversation();
	const after = (await current.entries({}, 100, undefined, ctx)).items;
	assert.deepEqual(after.slice(-firstPhase.length), firstPhase);
	const usage = await (await h.harness(ctx)).durable.snapshot(UsageDoc, current.id, ctx);
	assert.ok(usage);
	const total = Object.values(usage.models).reduce((sum, u) => sum + u.cost.total, 0);
	const effects = await readFile(join(folder, "effects"), "utf8");
	const raw = after.flatMap((e) => e.model ?? []).filter((m) => m.role === "assistant");
	assert.equal(raw.length, 7);
	assert.equal(
		raw.reduce((n, m) => n + m.usage.cost.total, 0),
		total,
	);
	assert.equal(await readFile(join(folder, "rc"), "utf8"), "17\n");
	assert.equal(await readFile(join(folder, "job.log"), "utf8"), "payload-4815\n");
	if (enabled) {
		const tokens = raw.toReversed();
		for (const [i, b] of bodies.entries()) {
			if (i === 0) continue;
			const earlier = tokens.slice(0, i);
			const input = earlier.reduce((n, m) => n + m.usage.totalTokens - m.usage.output, 0);
			const last = earlier.at(-1)!.usage;
			assert.ok(b.includes(`sum*=${input}/`));
			assert.ok(
				b.includes(`prev=${last.totalTokens - last.output}/${last.output}/${last.cacheRead}/${last.cacheWrite}`),
			);
		}
		assert.match(bodies.at(-1)!, /age=[1-9]\d*s/);
	}
	const bytes = bodies.map((b) => Buffer.byteLength(b));
	const meters = bodies.map((b) => Buffer.byteLength(b.match(/\[ctx~[^\]]+\]/)?.[0] ?? ""));
	t.diagnostic(
		`${enabled ? "Focus" : "Native"} ${JSON.stringify({ bytes, sum: bytes.reduce((a, b) => a + b), section: Buffer.byteLength(focus), meters, cache: raw.toReversed().map((m) => m.usage.cacheRead), estimate: bodies.map((b) => Number(b.match(/ctx~(\d+)/)?.[1]) || null), prompt: raw.toReversed().map((m) => m.usage.totalTokens - m.usage.output) })}`,
	);
	return { bodies, effects, history: JSON.stringify(after), total };
}

function verify({ bodies, effects, history, total }: Awaited<ReturnType<typeof replay>>) {
	assert.equal(bodies.length, 7, "incomplete trace");
	assert.equal(effects, "start\nside\nfinish\n", "order and count");
	assert.match(bodies[1]!, /FORGET_THIS_OUTPUT/, "before edit");
	for (const body of bodies.slice(2))
		assert.ok(!body.includes(marker) && !body.includes("x".repeat(512)), "deleted content returned");
	assert.match(bodies[2]!, /job.log pid rc release/, "selected text");
	assert.match(bodies[4]!, /still working/, "concurrent work");
	assert.ok(history.includes(marker) && history.includes("x".repeat(32000)), "raw history");
	assert.match(bodies[6]!, /payload-4815\\nstatus=17/, "result");
	assert.equal(total, 0.875, "spend");
	for (const [i, body] of bodies.entries()) {
		assert.deepEqual(names(body), ["bash", "codemode"], "declarations");
		assert.match(body, /\[ctx~\d+\/128000/, "meter");
		if (i) {
			assert.match(body, /prev=\S+ \$0\.125 /, "prior price");
			assert.ok(body.includes(`$~${0.125 * i} age=`), "cost feedback");
		}
	}
}

test("native and Focus: detach, edit, retry, work, restart, collect", async (t) => {
	const native = await replay(t, false);
	assert.ok(native.bodies.slice(1).every((b) => b.includes(marker)));
	for (const b of native.bodies) {
		assert.deepEqual(names(b), ["bash", "codemode", "edit", "handoff", "read", "write"]);
		assert.ok(!b.includes("[ctx~"));
	}
	assert.equal(native.effects, "start\nside\nfinish\n");
	const trace = await replay(t, true);
	verify(trace);
	const change = (i: number, f: (body: string) => string) => ({
		...trace,
		bodies: trace.bodies.with(i, f(trace.bodies[i]!)),
	});
	assert.throws(() => verify({ ...trace, effects: `start\n${trace.effects}` }), /order and count/);
	assert.throws(() => verify({ ...trace, effects: "start\nfinish\nside\n" }), /order and count/);
	assert.throws(() => verify(change(2, (b) => b + marker)), /deleted content/);
	assert.throws(() => verify({ ...trace, history: "" }), /raw history/);
	assert.throws(() => verify(change(6, (b) => b.replace("payload-4815", ""))), /result/);
	assert.throws(() => verify({ ...trace, total: 0 }), /spend/);
	assert.throws(() => verify(change(4, (b) => b.replace("$~0.5 ", "$~0 "))), /cost feedback/);
	assert.throws(() => verify(change(3, (b) => b.replace('"tools":[', '"tools":[{"name":"read"},'))), /declarations/);
});

test("sparse edit: retain the original instruction through detach, retry, work, restart and collection", async (t) => {
	const trace = await replay(
		t,
		true,
		`// @focus
return {keep:[ctx[0],'job.log pid rc release effects; never relaunch; read exit status']}`,
	);
	verify(trace);
	for (const b of trace.bodies) assert.match(b, /launch once/);
	assert.match(trace.history, /cunninglab.focus.edit/);
});
