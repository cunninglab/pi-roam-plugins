import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { STOP_PREFIX, STOP_QUESTION } from "./fixtures/sidechat-faux/contract.ts";
import { input, log, panel, ready, replay } from "./replay.ts";

test("release cancelled threads and their drafts after bursts of tab churn", async (t) => {
	const { browser: b, server } = await replay(t);
	const tab = `${panel} [role=tab]`;
	const label = (name: string) => `${panel} [aria-label="${name}"]`;
	const take = async () => {
		await b.call("HeapProfiler.collectGarbage");
		return {
			heap: await b.call("Runtime.getHeapUsage"),
			dom: (await b.call("Memory.getDOMCounters")) as { nodes: number; jsEventListeners: number },
		};
	};
	await b.click("[data-btw]");
	await b.type(input, "Keep only this draft.");
	await b.wait(ready);
	const samples = [await take()];
	for (let batch = 0; batch < 3; batch++) {
		for (let i = 0; i < 24; i++) {
			await b.click(label("New thread"));
			await b.type(input, i < 4 ? STOP_QUESTION : "draft".repeat(100));
			await b.wait(ready);
			if (i < 4) {
				await b.enter();
				await b.wait(`document.querySelector('${log}').innerText.includes('${STOP_PREFIX}')`);
			}
		}
		assert.equal(await b.evaluate(`document.querySelectorAll('${tab}').length`), 25);
		samples.push(await take());
		for (let i = 0; i < 24; i++) {
			await b.click(`${tab}:last-child`);
			await b.click(label("Delete thread"));
			await b.click(label("Confirm delete thread"));
		}
		await b.wait(ready);
		assert.equal(await b.evaluate(`document.querySelectorAll('${tab}').length`), 1);
		assert.equal(await b.evaluate(`document.querySelector('${input}').value`), "Keep only this draft.");
		assert.equal(await b.evaluate(`document.querySelector('${log}').innerText.includes('${STOP_PREFIX}')`), false);
		samples.push(await take());
	}
	// Pi Roam v1/web/held-store.ts: wait past HELD_LINGER_MS before sampling released holds.
	await delay(31000);
	samples.push(await take());
	if (process.env.SIDECHAT_SAMPLE) await writeFile(process.env.SIDECHAT_SAMPLE, JSON.stringify(samples));
	t.diagnostic(JSON.stringify(samples));
	const afterFirst = samples[2].dom;
	const afterLast = samples[6].dom;
	assert.ok(
		afterLast.nodes - afterFirst.nodes < 24,
		`DOM nodes after clearing 24 then 72 branches: ${afterFirst.nodes} -> ${afterLast.nodes}`,
	);
	assert.ok(
		samples[7].dom.jsEventListeners <= samples[0].dom.jsEventListeners + 4,
		"unused holds outlived the SDK linger window",
	);
	assert.deepEqual(b.errors, []);
	assert.deepEqual(server.errors, []);
});
