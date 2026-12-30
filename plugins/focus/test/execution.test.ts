import assert from "node:assert/strict";
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { answer, bash, capture, ctx, lab, script, until } from "./lab.ts";

function running(pid: string) {
	const proc = `/proc/${pid.trim()}/status`;
	try {
		return !/^State:\s+[ZX]/m.test(readFileSync(proc, "utf8"));
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
		throw error;
	}
}

test(
	"Bash exit, command deadlines, child group, script deadline and bounded output",
	{ skip: process.platform !== "linux" },
	async (t) => {
		const { h, folder, ask } = await lab(t);
		await ask(
			"limits",
			bash("echo started; (sleep 10; touch orphan) & echo $! > child; wait", 0.4),
			bash("touch invalid", 0),
			script(`return await tools.bash({command:'printf hello; exit 29'})`),
			script(
				`// @options: {"timeout_ms":500}\nawait tools.bash({command:'echo $$ > nested; sleep 10; touch late',timeout:20})`,
			),
			bash(`echo HEAD; seq 1 2400; echo TAIL`),
			script(
				`const r=await tools.bash({command:'echo HEAD; seq 1 2400; echo TAIL'});return [r.output.startsWith('HEAD'),r.output.includes('TAIL'),r.exitCode]`,
			),
			answer("ok"),
		);
		const [deadline, invalid, exit, timeout, spill, reduced] = h.results();
		assert.match(deadline!.text, /timed out after 0.4 seconds/);
		assert.ok(deadline!.isError && invalid!.isError && timeout!.isError);
		assert.match(invalid!.text, /Invalid timeout/);
		assert.match(exit!.text, /"exitCode":29/);
		assert.match(timeout!.text, /Script timed out/);
		for (const f of ["child", "nested"]) {
			const pid = readFileSync(join(folder, f), "utf8");
			await until(() => !running(pid));
		}
		for (const file of ["orphan", "invalid", "late"]) assert.equal(existsSync(join(folder, file)), false);
		assert.doesNotMatch(spill!.text, /HEAD/);
		assert.match(spill!.text, /TAIL/);
		const path = spill!.text.match(/Full output: ([^\n]+)/)?.[1];
		assert.ok(path, spill!.text.slice(-280));
		assert.match(readFileSync(path, "utf8"), /^HEAD\n.*TAIL\n$/s);
		unlinkSync(path);
		assert.match(reduced!.text, /\[true,true,0\]/);
	},
);

test(
	"Stop interrupts foreground and a focus draft, not an explicitly detached job",
	{ skip: process.platform !== "linux" },
	async (t) => {
		const { h, folder, conversation, bodies, ask } = await lab(t);
		const c = await conversation();
		h.respond([
			capture(bodies, bash(`sleep 15 </dev/null > log 2>&1 & echo $! > background`)),
			capture(
				bodies,
				script(
					`// @focus\nawait tools.bash({command:'echo $$ > foreground; sleep 15; touch late'});return {keep:'must not commit'}`,
				),
			),
		]);
		const run = h.ask("preserve", ctx);
		await until(() => existsSync(join(folder, "foreground")));
		const pid = (file: string) => readFileSync(join(folder, file), "utf8").trim();
		await c.abort(ctx);
		assert.equal((await run).status, "unanswered");
		await until(() => !running(pid("foreground")));
		assert.ok(running(pid("background")));
		assert.equal((await c.context(ctx)).head, undefined);
		await ask("stop job", bash('kill -TERM "$(cat background)"'), answer("ok"));
		assert.equal(h.results().at(-1)?.isError, false);
		await until(() => !running(pid("background")));
		assert.equal(existsSync(join(folder, "late")), false);
	},
);

test("worker exit after Bash intent never repeats the effect on resume", async (t) => {
	const { h, folder, bodies, conversation } = await lab(t);
	const c = await conversation();
	h.respond([
		capture(bodies, script(`await tools.bash({command:'echo once >> started; sleep 15; touch late'})`)),
		capture(bodies, answer("no replay")),
	]);
	const work = await c.submit({ type: "input", content: "run once" }, ctx);
	await until(() => existsSync(join(folder, "started")));
	await h.restart(ctx);
	const { durable } = await h.harness(ctx);
	const resumed = await durable.submission(work.id, ctx);
	assert.ok(resumed);
	assert.equal((await resumed.wait(ctx)).status, "done");
	assert.equal(bodies.length, 2);
	assert.match(bodies[1]!, /interrupted/);
	assert.equal(readFileSync(join(folder, "started"), "utf8"), "once\n");
	assert.equal(existsSync(join(folder, "late")), false);
});

test("background syntax without redirection can outlive the shell yet time out the tool", async (t) => {
	const { ask, h } = await lab(t, false);
	await ask(
		"pipes",
		bash(`(for i in {1..400}; do echo held; sleep .02; done) & exit 7`, 0.6),
		script(`try {await tools.bash({command:'sleep 4',timeout:.3})}catch(e){return String(e)}`),
		answer("ok"),
	);
	const [pipe, timed] = h.results();
	assert.ok(pipe?.isError);
	assert.match(pipe.text, /exited with code 7.*background processes/);
	assert.equal(timed?.isError, false);
	assert.match(timed!.text, /timed out after 0.3/);
});
