import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { CodingApp, Project } from "@earendil-works/pi-roam/v1/coding";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { DESKTOP, ids, openPage, owner, targetPath } from "@earendil-works/pi-roam/v1/testing";
import { FixtureProvider } from "./fixtures/sidechat-faux/contract.ts";
import { installed } from "./package.ts";

export const panel = 'section[aria-label="Sidechat"]';
export const input = `${panel} textarea`;
export const log = `${panel} [aria-label="Thread replies"]`;
export const ready = `document.querySelector('${panel} [aria-label="Ask"]:not(:disabled)')`;
export const done = `document.querySelector('${panel} [aria-label="Insert reply into main draft"]')`;

export async function replay(t: TestContext, handoffMs = 0) {
	const folder = await mkdtemp(join(tmpdir(), "sidechat-stream-"));
	t.after(() => rm(folder, { recursive: true, force: true }));
	const fixture = join(folder, "provider");
	await cp(new URL("./fixtures/sidechat-faux/", import.meta.url), fixture, { recursive: true });
	let product = await installed(t);
	if (handoffMs !== 0) {
		if (!Number.isInteger(handoffMs) || handoffMs < 0 || handoffMs > 5000)
			throw new Error("Expected a diagnostic delay of 0 to 5000 ms");
		const copy = join(folder, "instrumented");
		await cp(product, copy, { recursive: true });
		const file = join(copy, "worker.ts");
		const code = await readFile(file, "utf8");
		const marker = "return settled;";
		if (code.split(marker).length !== 2) throw new Error("Sidechat handoff probe no longer matches this worker");
		await writeFile(
			file,
			code.replace(marker, `await new Promise(resolve=>setTimeout(resolve,${handoffMs})); ${marker}`),
		);
		product = copy;
	}
	const page = await openPage({ plugins: [product, fixture], as: owner, viewport: DESKTOP }, context);
	t.after(() => page.close(context));
	const by = { kind: "person", person: page.as.person } as const;
	const path = await page.server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const { workspace: project } = await makeWorkspace(
			things,
			Project,
			{ workspace: pi, name: "Atlas", by, input: { folder: ids.folder(folder) } },
			ctx,
		);
		const { thing: provider } = await makeThing(
			things,
			FixtureProvider,
			{ workspace: project, name: "Paced test provider", by, input: {} },
			ctx,
		);
		const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
		const { workspace } = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace: project, name: "Migration plan", by, input: { model } },
			ctx,
		);
		return targetPath([pi, project, workspace], { kind: "workspace", workspace }, { kind: "app", app: CodingApp });
	}, context);
	await page.open(path);
	await page.browser.wait(`document.querySelector('[data-btw]')`);
	return page;
}
