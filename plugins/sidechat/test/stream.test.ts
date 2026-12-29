import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import {
	ANCHOR,
	END,
	LONG,
	MAIN_ANSWER,
	MAIN_QUESTION,
	STOP_QUESTION,
	STREAM,
	TABLE,
} from "./fixtures/sidechat-faux/contract.ts";
import { done, input, log, panel, ready, replay } from "./replay.ts";
import { stress } from "./stress.ts";

test("a selected sentence stays readable through Markdown updates and completion", async (t) => {
	const { browser: b, server } = await replay(t, Number(process.env.SIDECHAT_HANDOFF_MS ?? 0));
	await b.click("[data-btw]");
	await b.type(input, STREAM);
	await b.wait(ready);
	await b.enter();
	await b.wait(`document.querySelector('${log} p')?.textContent.includes('${ANCHOR}')`);
	await b.evaluate(`(()=>{
 const log=()=>document.querySelector('${log}');
 const text=log().querySelector('p').firstChild;
 const range=new Range();range.setStart(text,0);range.setEnd(text,9);
 const sel=getSelection();sel.removeAllRanges();sel.addRange(range);
 window.samples=[];
 function observe(){
 const el=log();const body=el?.querySelector('p');
 const r=body?.getBoundingClientRect(); const v=el?.getBoundingClientRect();
 samples.push({ms:Math.round(performance.now()),readable:Boolean(body?.textContent.includes('${ANCHOR}')&&r.height&&r.bottom>v.top&&r.top<v.bottom&&body.checkVisibility({opacityProperty:true,visibilityProperty:true})),selection:String(sel),y:r?.top,scroll:el?.scrollTop,done:Boolean(${done})});
 if(!(${done}))requestAnimationFrame(observe);
 }
 observe();
 })()`);
	const shots = process.env.SIDECHAT_FRAMES;
	if (shots) {
		await mkdir(shots, { recursive: true });
		const start = Date.now();
		do {
			const ms = await b.evaluate<number>("Math.round(performance.now())");
			await b.screenshot(join(shots, `${ms}.png`));
		} while (Date.now() - start < 6000 && !(await b.evaluate(`Boolean(${done})`)));
		await b.screenshot(join(shots, "final.png"));
	}
	await b.wait(`(${done}) && samples.at(-1)?.done`);
	const samples =
		await b.evaluate<{ ms: number; readable: boolean; selection: string; y: number; scroll: number }[]>("samples");
	if (shots) await writeFile(join(shots, "frames.json"), JSON.stringify(samples));
	const missing = samples.filter((s) => !s.readable);
	t.diagnostic(
		JSON.stringify({ frames: samples.length, missing: missing.length, firstGap: missing[0], last: samples.at(-1) }),
	);
	assert.ok((await b.evaluate<string>(`document.querySelector('${log}').innerText`)).includes(END));
	assert.deepEqual(missing.slice(0, 1), [], "the visible answer disappeared");
	assert.deepEqual([...new Set(samples.map((s) => s.selection))], ["Read this"], "the selected text was lost");
	assert.ok(await b.evaluate(`!!document.querySelector('${panel} [aria-label="Insert selection into main draft"]')`));
	await b.click(`${panel} [aria-label="New thread"]`);
	await b.type(input, TABLE);
	await b.wait(ready);
	await b.enter();
	await b.wait(`document.querySelector('${log} p')?.textContent.includes('Reading sample')`);
	await b.evaluate(
		`(()=>{const node=document.querySelector('${log} p').firstChild; const at=node.textContent.indexOf('Reading');getSelection().setBaseAndExtent(node,at+7,node,at)})()`,
	);
	await b.wait(`${done} && document.querySelector('${log} th')`);
	assert.equal(await b.evaluate("String(getSelection())"), "Reading");
	assert.equal(await b.evaluate("getSelection().direction"), "backward");
	assert.deepEqual(b.errors, []);
	assert.deepEqual(server.errors, []);
});

test("concurrent replies, draft isolation and keyboard navigation", async (t) => {
	const { browser: b, server } = await replay(t);
	await b.click("[data-btw]");
	await b.wait(`document.querySelector('${panel}')?.innerText.includes('faux-1')`);
	await stress(b);
	const tab = `${panel} [role=tab][aria-selected=true]`;
	await b.evaluate(`document.querySelector('${tab}').focus()`);
	for (const type of ["keyDown", "keyUp"]) await b.call("Input.dispatchKeyEvent", { type, key: "ArrowLeft" });
	assert.equal(await b.evaluate(`document.activeElement?.getAttribute('role')`), "tab");
	assert.deepEqual(b.errors, []);
	assert.deepEqual(server.errors, []);
});

test("a pause flushes the last burst and switching threads preserves the reading position", async (t) => {
	const { browser: b, server } = await replay(t);
	const q = `document.querySelector('${log}')`;
	const submit = async (question: string) => {
		await b.type(input, question);
		await b.wait(ready);
		await b.enter();
	};
	await b.click("[data-btw]");
	await submit(LONG);
	await b.wait(`${q}.querySelectorAll('p').length>40`);
	await b.evaluate(`${q}.scrollTop=160`);
	await b.wait(done);
	const completed = await b.evaluate<number>(`${q}.scrollTop`);
	await b.click(`${panel} [aria-label="New thread"]`);
	await submit(STOP_QUESTION);
	await b.wait(`${q}.innerText.includes('The answer starts here.')`);
	await b.click(`${panel} [role=tab]`);
	await b.wait(done);
	const restored = await b.evaluate<number>(`${q}.scrollTop`);
	await b.click(`${panel} [role=tab]:nth-child(2)`);
	await b.wait(`document.querySelector('${panel} [aria-label="Stop reply"]')`);
	const flushed = await b.evaluate(`new Promise(resolve=>{const start=performance.now();function check(){
 if(${q}.innerText.includes('Still waiting.'))resolve(true);else if(performance.now()-start>500)resolve(false);else requestAnimationFrame(check);
 }check()})`);

	await b.type(input, MAIN_QUESTION);
	await b.click(`${panel} [aria-label="Stop reply"]`);
	await b.wait(`${q}.innerText.includes('Reply stopped.')`);
	assert.deepEqual({ completed, restored, flushed }, { completed: 160, restored: 160, flushed: true });
	assert.equal(await b.evaluate(`document.querySelector('${input}').value`), MAIN_QUESTION);
	await b.wait(ready);
	await b.enter();
	await b.wait(`${done} && ${q}.innerText.includes('${MAIN_ANSWER}')`);
	assert.equal(await b.evaluate(`${q}.innerText.includes('Reply stopped.')`), false);
	assert.deepEqual(b.errors, []);
	assert.deepEqual(server.errors, []);
});
