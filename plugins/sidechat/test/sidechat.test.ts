import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { CodingApp, Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	DESKTOP,
	ids,
	openPage,
	owner,
	PHONE,
	TEST_MODEL_PROVIDER,
	targetPath,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { openByKeyboard } from "./latency.ts";
import { installed } from "./package.ts";

it("keeps the main draft and inserts only on request in the Coding app", async (t) => {
	const page = await openPage(
		{ plugins: [await installed(t), TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP },
		context,
	);
	const folder = await mkdtemp(join(tmpdir(), "sidechat-page-"));
	try {
		const { server, browser: b } = page;
		const shots = process.env.SIDECHAT_SHOTS;
		if (shots) await mkdir(shots, { recursive: true });
		const capture = (name: string) => (shots ? b.screenshot(join(shots, `${name}.png`)) : undefined);
		const by = { kind: "person", person: page.as.person } as const;
		const { pi, project } = await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);
			const { workspace: project } = await makeWorkspace(
				things,
				Project,
				{ workspace: pi, name: "Atlas", by, input: { folder: ids.folder(folder) } },
				ctx,
			);
			return { pi, project };
		}, context);
		const provider = await testModelProvider(
			server,
			{
				workspace: project,
				by: page.as,
				script: ["Replay writes before cutover. Verify the row counts.", "Keep the old table for rollback."],
			},
			context,
		);
		const { workspace } = await server.host.root(
			async (ctx) =>
				makeWorkspace(
					await ctx.get(Things, {}),
					SessionWorkspace,
					{
						workspace: project,
						name: "Migration plan",
						by,
						input: { model: { provider, model: ids.model("faux-1"), thinking: "off" } },
					},
					ctx,
				),
			context,
		);
		await page.open(
			targetPath([pi, project, workspace], { kind: "workspace", workspace }, { kind: "app", app: CodingApp }),
		);
		const field = "[data-composer-field] [contenteditable=true]";
		await b.wait(`document.querySelector('${field}')`);
		await b.type(field, "How do we cut over without losing writes?");
		await b.enter();
		await b.wait(`document.querySelector('[data-transcript-answer]')?.innerText.includes('row counts')`);
		await b.type(field, "Keep this draft.");
		const panel = 'section[aria-label="Sidechat"]';
		const question = `${panel} textarea`;
		const text = (selector: string) => b.evaluate<string>(`document.querySelector('${selector}').innerText`);
		const elapsed = await openByKeyboard(b, question);
		await b.type(question, "What about writes during migration?");
		await b.wait(
			`document.querySelector('${panel} [aria-label="Ask"]:not(:disabled)') || document.querySelector('${panel}').innerText.includes('Offline')`,
		);
		await b.click(`${panel} [aria-label="Thread source"]`);
		const preview = `${panel} [aria-label="Frozen source preview"]`;
		assert.match(await text(preview), /How do we cut over/);
		assert.doesNotMatch(await text(preview), /Keep this draft/);
		await capture("ask");
		const select = `${panel} [aria-label="Choose source message"]`;
		await b.evaluate(
			`(()=>{const s=document.querySelector('${select}');s.value='none';s.dispatchEvent(new Event('change',{bubbles:true}))})()`,
		);
		await b.wait(`!document.querySelector('${preview}')`);
		await b.click(`${panel} [title="Reset source from the latest conversation"]`);
		await b.wait(`document.querySelector('${preview}')`);
		assert.match(await text(preview), /How do we cut over/);
		await b.click(`${panel} [aria-label="Thread source"]`);
		await b.click(question);
		assert.match(await text(panel), /faux-1/);
		await b.evaluate(`(()=>{
 const box=document.querySelector('${question}');
 box.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
 box.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true}));
 box.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));
 })()`);
		assert.equal(
			await b.evaluate(`document.querySelector('${question}').value`),
			"What about writes during migration?",
		);
		await b.enter();
		const insert = `${panel} [aria-label="Insert reply into main draft"]`;
		await b.wait(
			`document.querySelector('${insert}') || document.querySelector('${panel}').innerText.includes('Try asking')`,
		);
		assert.match(await text(panel), /Replay writes before cutover/);
		assert.equal((await text(field)).trim(), "Keep this draft.");
		await b.evaluate(
			`void Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{window.copied=value}},configurable:true})`,
		);
		await b.click(`${panel} [aria-label="Copy reply"]`);
		await b.wait(`window.copied && document.querySelector('${panel}').innerText.includes('Copied')`);
		assert.equal(await b.evaluate("window.copied"), "Replay writes before cutover. Verify the row counts.");
		await b.type(question, "What do we verify?");
		await b.enter();
		await b.wait(`document.querySelectorAll('${insert}').length===2`);
		await b.click(`${panel} [aria-label="Branch from this reply"]`);
		assert.equal(await b.evaluate(`document.querySelectorAll('${insert}').length`), 1, "branch excludes later turns");
		await b.type(question, "Is there a cheaper approach?");
		await b.click(`${panel} [aria-label="Thread source"]`);
		const frozen = await text(preview);
		await b.click(`${panel} [aria-label="Refresh model"]`);
		await b.wait(`document.querySelector('${panel} [aria-label="Ask"]:not(:disabled)')`);
		assert.equal(await text(preview), frozen);
		await b.click(`${panel} [aria-label="Thread source"]`);
		assert.match(await text(panel), /Cleared on reload/);
		await b.callBrowser("Browser.setDownloadBehavior", {
			browserContextId: b.context,
			behavior: "allow",
			downloadPath: folder,
		});
		await b.click(`${panel} [aria-label^="Download thread"]`);
		let exported = "";
		for (let attempt = 0; attempt < 50 && !exported; attempt++) {
			await delay(50);
			exported = await readFile(join(folder, "sidechat.txt"), "utf8").catch(() => "");
		}
		assert.match(exported, /cheaper approach/);
		assert.match(exported, /Replay writes/);
		assert.doesNotMatch(exported, /Keep this draft|What do we verify/);
		await capture("branch");
		await b.click(`${panel} [aria-label="Delete thread"]`);
		await b.click(`${panel} [aria-label="Confirm delete thread"]`);
		assert.equal(await b.evaluate(`document.querySelectorAll('${insert}').length`), 2, "parent stays intact");
		await capture("reply");
		await b.click(`${panel} [aria-label="New thread"]`);
		await b.type(question, "A second draft");
		await b.click(`${panel} [role="tab"]`);
		assert.equal(await b.evaluate(`document.querySelector('${question}').value`), "");
		await b.wait(`document.querySelector('${insert}:not(:disabled)')`);
		await b.evaluate(
			`(() => { const p=document.querySelector('${panel} [aria-label="Thread replies"] p');const range=new Range(); range.setStart(p.firstChild,0); range.setEnd(p.firstChild,12);window.getSelection().removeAllRanges(); window.getSelection().addRange(range);})()`,
		);
		await b.click(`${panel} [aria-label="Insert selection into main draft"]`);
		await b.wait(`document.querySelector('${field}').innerText.includes('Replay')`);
		assert.match(await text(field), /Keep this draft\./);
		assert.doesNotMatch(await text(field), /cutover/);
		assert.equal(await b.evaluate(`document.querySelectorAll('[data-transcript-answer]').length`), 1);
		await b.click(`${panel} [role="tab"]:nth-child(2)`);
		assert.equal(await b.evaluate(`document.querySelector('${question}').value`), "A second draft");
		await b.evaluate(
			`(()=>{const answer=document.querySelector('[data-transcript-answer] p');const r=new Range();r.setStart(answer.firstChild,0);r.setEnd(answer.firstChild,13);window.getSelection().removeAllRanges();window.getSelection().addRange(r)})()`,
		);
		await b.click("[data-btw]");
		await b.wait(`document.querySelector('${panel}').innerText.includes('Selection')`);
		await b.click(`${panel} [aria-label="Thread source"]`);
		assert.equal(await text(preview), "Replay writes");
		await b.click(`${panel} [role="tab"]:nth-child(2)`);
		await b.size(PHONE);
		await b.colorScheme("dark");
		await b.click(question);
		await capture("phone");
		assert.equal(
			await b.evaluate(`document.querySelector('${question}').value`),
			"A second draft",
			"layout switch preserves active draft",
		);
		assert.equal(await b.evaluate(`document.querySelector('${panel}').scrollWidth<=innerWidth`), true);
		await b.click(`${panel} [role="tab"]`);
		assert.equal(await b.evaluate(`document.querySelectorAll('${insert}').length`), 2, "phone preserves history");
		await capture("narrow");
		await b.click(insert);
		await b.wait(
			`document.querySelector('${field}').getBoundingClientRect().width>0 && document.querySelector('${field}').innerText.includes('cutover')`,
		);
		assert.match(await text(field), /Keep this draft/);
		await b.click("[data-btw]");
		await b.size(DESKTOP);
		await b.wait(`document.querySelector('${insert}')`);
		await b.click(`${panel} [role="tab"]:nth-child(2)`);
		assert.equal(await b.evaluate(`document.querySelector('${question}').value`), "A second draft");
		await b.call("Page.addScriptToEvaluateOnNewDocument", {
			source: `Object.defineProperty(navigator,'languages',{value:['zh-CN']})`,
		});
		await b.call("Page.reload");
		await b.wait(`document.documentElement.lang.startsWith('zh')&&document.querySelector('[data-btw]')`);
		await b.click("[data-btw]");
		await b.wait(`document.querySelector('${panel} textarea[aria-label="在分支中提问"]')`);
		assert.equal(await b.evaluate(`document.querySelectorAll('${panel} [role="tab"]').length`), 1);
		assert.equal(await b.evaluate(`document.querySelector('${question}').value`), "");
		await b.type(question, "如何回滚？");
		await b.wait(`document.querySelector('${panel} [aria-label="提问"]:not(:disabled)')`);
		await capture("chinese");
		assert.deepEqual(b.errors, []);
		assert.deepEqual(server.errors, []);
		if (elapsed !== undefined) t.diagnostic(`Alt+/ to focused frame: ${elapsed.toFixed(1)} ms`);
	} finally {
		await page.close(context);
		await rm(folder, { recursive: true, force: true });
	}
});
