import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { test } from "node:test";
import type { Browser } from "@earendil-works/pi-roam/v1/testing";
import { ANCHOR, COUNT, chunk, END, LONG } from "./fixtures/sidechat-faux/contract.ts";
import { openByKeyboard } from "./latency.ts";
import { done, input, log, panel, ready, replay } from "./replay.ts";

async function memory(b: Browser, collect = true) {
	if (collect) await b.call("HeapProfiler.collectGarbage");
	const heap = (await b.call("Runtime.getHeapUsage")) as { usedSize: number };
	const dom = (await b.call("Memory.getDOMCounters")) as { nodes: number; jsEventListeners: number };
	return { epoch: Date.now(), heap: heap.usedSize, nodes: dom.nodes, listeners: dom.jsEventListeners };
}

const interval = Number(process.env.SIDECHAT_STEP ?? 5);
const question = interval === 5 ? LONG : `${LONG} [${interval}ms]`;
async function open(b: Browser) {
	const keyboard = process.env.SIDECHAT_KEYBOARD === "1";
	await b.evaluate(`document.addEventListener('${keyboard ? "keydown" : "click"}',()=>{
 const start=performance.now();const result=window.openTimes={epoch:Date.now()};
 document.addEventListener('input',()=>result.input=performance.now()-start,{once:true,capture:true});
 function frame(){
 const field=document.querySelector('${input}');
 const root=document.querySelector('${panel}');
 const now=performance.now()-start;
 if(root&&root.getBoundingClientRect().width)result.panel??=now;
 if(field&&field.getBoundingClientRect().width&&field===document.activeElement)result.focus??=now;
 if(root?.innerText.includes('faux-1')&&root.getBoundingClientRect().width)result.model??=now;
 if(${ready})result.ask??=now;
 if(!(result.focus&&result.model&&result.ask)&&now<10000)requestAnimationFrame(frame);
 }requestAnimationFrame(frame);
 },{capture:true,once:true})`);
	if (keyboard) await openByKeyboard(b, input);
	else await b.click("[data-btw]");
	await b.wait(`document.activeElement===document.querySelector('${input}')`);
	await b.call("Input.insertText", { text: question });
	await b.wait("openTimes.focus && openTimes.ask && openTimes.model");
	return b.evaluate("openTimes");
}

test("cold open and paced rendering in a fresh session", async (t) => {
	assert.ok([1, 2, 5].includes(interval));
	const { browser: b, server } = await replay(t);
	const before = await memory(b);
	const cold = await open(b);
	const opened = await memory(b);
	await b.evaluate(`document.addEventListener('keydown',()=>{
 const start=performance.now();let last=-1;window.presentation=[];
 function frame(){
 const el=document.querySelector('${log}');
 const size=el?.textContent.includes('${ANCHOR}')?el.textContent.length:0;
 const now=performance.now()-start;
 const done=Boolean(${done});
 if(size!==last||done)presentation.push({ms:now,size,done});
 last=size;
 if(!done&&now<15000)requestAnimationFrame(frame);
 }requestAnimationFrame(frame);
 },{capture:true,once:true})`);
	await b.enter();
	await b.wait("presentation.at(-1)?.done");
	const transient = await memory(b, false);
	const series = await b.evaluate<{ ms: number; size: number; done: boolean }[]>("presentation");
	const complete = series.at(-1);
	const first = series.find((x) => x.size > 0);
	assert.ok(complete?.done && first && !first.done);
	const parts = [ANCHOR, ...Array.from({ length: COUNT }, (_, i) => chunk(i).trim()), END];
	const paragraphs = await b.evaluate<string[]>(`Array.from(document.querySelectorAll('${log} p'),p=>p.textContent)`);
	assert.deepEqual(paragraphs, parts);
	const settled = await memory(b);
	await b.click(`${panel} [aria-label="Back to main conversation"]`);
	await b.wait(`document.querySelector('[data-btw]').getBoundingClientRect().width>0`);
	const warm = await open(b);
	await b.click(`${panel} [aria-label="Delete thread"]`);
	await b.click(`${panel} [aria-label="Confirm delete thread"]`);
	await b.wait(`!(${done}) && document.querySelector('${panel}').innerText.includes('faux-1')`);
	const cleared = await memory(b);
	const bytes = settled.heap - before.heap;
	const units = parts.join("\n\n").length;
	const result = {
		interval,
		cold,
		warm,
		before,
		opened,
		transient,
		settled,
		cleared,
		bytes,
		units,
		perSecond: (units * 1000) / complete.ms,
		first: first.ms,
		total: complete.ms,
		updates: series.filter((s) => s.size > 0 && !s.done).length,
		gaps: series.filter((s) => !s.size && s.ms > first.ms).length,
	};
	assert.deepEqual(b.errors, []);
	assert.deepEqual(server.errors, []);
	if (process.env.SIDECHAT_SAMPLE) await writeFile(process.env.SIDECHAT_SAMPLE, JSON.stringify({ ...result, series }));
	t.diagnostic(JSON.stringify(result));
});
