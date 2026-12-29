import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, sessionOf, until, uuidv7, withTicks } from "@earendil-works/pi-roam/v1";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, owner, person, ROOT_CONVERSATION, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { Sidechat } from "../contract.ts";
import {
	FixtureProvider,
	MAIN_ANSWER,
	MAIN_QUESTION,
	SIDE_ANSWER,
	SIDE_QUESTION,
	STOP_PREFIX,
	STOP_QUESTION,
} from "./fixtures/sidechat-faux/contract.ts";

import { installed } from "./package.ts";

const FAUX = fileURLToPath(new URL("./fixtures/sidechat-faux/", import.meta.url));

test("sidechat snapshots, answers without tools, and stops without changing main", { timeout: 20000 }, async (t) => {
	const fixture = await mkdtemp(join(tmpdir(), "sidechat-test-provider-"));
	t.after(() => rm(fixture, { recursive: true, force: true }));
	await cp(FAUX, fixture, { recursive: true });
	const server = await testServer({ plugins: [await installed(t), fixture] }, context);
	t.after(() => server.close(context));
	const by = await owner(server, context);
	const workspace = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const provider = await server.host.root(
		async (ctx) =>
			(
				await makeThing(
					await ctx.get(Things, {}),
					FixtureProvider,
					{ workspace, name: "Synthetic model provider", by: { kind: "person", person: by.person }, input: {} },
					ctx,
				)
			).thing,
		context,
	);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	const session = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const made = await makeWorkspace(
			things,
			SessionWorkspace,
			{
				workspace,
				name: "Example session",
				input: { model },
				by: { kind: "person", person: by.person },
			},
			ctx,
		);
		return sessionOf(made.workspace);
	}, context);
	const client = await server.client(by, context);
	await client.root(
		async (ctx) => {
			const at = { session, conversation: ROOT_CONVERSATION };
			const feed = await ctx.get(AgentConversation, at);
			const send = withTicks(feed, "send");
			const read = withTicks(feed, "read");
			assert.ok(send && read, "owner can read and write the main conversation");
			await send.submit({ parts: [MAIN_QUESTION], whenBusy: "steer", requestId: uuidv7() }, ctx);
			const before = await until(
				read.view,
				(view) => entriesOf(view).some((entry) => JSON.stringify(entry).includes(MAIN_ANSWER)),
				within("main conversation's faux answer", ctx),
			);
			const sidechat = withTicks(await ctx.get(Sidechat, { ...at, thread: "summary" }), "send");
			assert.ok(sidechat, "owner can use the sidechat remote");
			const snapshot = await sidechat.snapshot({}, ctx);
			assert.deepEqual(snapshot.model, model);
			assert.deepEqual(
				snapshot.entries.map(({ role, text }) => ({ role, text })),
				[
					{ role: "user", text: MAIN_QUESTION },
					{ role: "assistant", text: MAIN_ANSWER },
				],
			);
			const ask = (question: string) => sidechat.ask({ model, source: MAIN_ANSWER, history: [], question }, ctx);
			assert.deepEqual(await ask(SIDE_QUESTION), { status: "done", text: SIDE_ANSWER });
			const reply = await until(sidechat.reply, ({ status }) => status !== "streaming" && status !== "idle", ctx);
			assert.deepEqual(reply, { status: "done", text: SIDE_ANSWER });
			const stopped = ask(STOP_QUESTION);
			try {
				await until(
					sidechat.reply,
					({ status, text }) => status === "streaming" && text.includes(STOP_PREFIX),
					within("live reply", ctx),
				);
				const other = withTicks(await ctx.get(Sidechat, { ...at, thread: "concurrent" }), "send");
				assert.ok(other);
				const input = { model, source: MAIN_ANSWER, question: SIDE_QUESTION, history: [] };
				assert.deepEqual(await other.ask(input, ctx), { status: "done", text: SIDE_ANSWER });
				assert.equal(sidechat.reply.value.status, "streaming");
				assert.equal(
					(await other.ask({ ...input, model: { ...model, model: ids.model("wrong") } }, ctx)).status,
					"changed",
				);
			} finally {
				await sidechat.stop(ctx);
			}
			assert.equal((await stopped).status, "stopped");
			const afterStop = await until(sidechat.reply, ({ status }) => status !== "streaming", ctx);
			assert.equal(afterStop.status, "stopped");
			assert.deepEqual(entriesOf(read.view.value), entriesOf(before));
			assert.deepEqual(await sidechat.snapshot({}, ctx), snapshot);
			const stopMain = withTicks(feed, "stop");
			assert.ok(stopMain);
			await send.submit({ parts: [STOP_QUESTION], whenBusy: "steer", requestId: uuidv7() }, ctx);
			await until(read.view, (view) => JSON.stringify(view).includes(STOP_PREFIX), within("busy main", ctx));
			try {
				assert.deepEqual(await ask(SIDE_QUESTION), { status: "done", text: SIDE_ANSWER });
				const running = ask(STOP_QUESTION);
				await until(
					sidechat.reply,
					({ status, text }) => status === "streaming" && text.includes(STOP_PREFIX),
					within("overlap", ctx),
				);
				await sidechat.stop(ctx);
				assert.equal((await running).status, "stopped");
				assert.ok(JSON.stringify(read.view.value).includes(STOP_PREFIX));
			} finally {
				await stopMain.abort(ctx);
			}
		},
		within("sidechat remote", context),
	);
	const viewer = await person(server, { name: "Read-only guest", in: [session], role: "viewer" }, context);
	await (await server.client(viewer, context)).root(
		async (ctx) => {
			const at = { session, conversation: ROOT_CONVERSATION };
			assert.ok(withTicks(await ctx.get(AgentConversation, at), "read"), "guest can read main");
			const guest = await ctx.get(Sidechat, { ...at, thread: "summary" });
			assert.equal(
				withTicks(guest, "send"),
				undefined,
				"guest cannot read or call the sidechat's send-only members",
			);
		},
		within("guest admission", context),
	);
});

function entriesOf(view: unknown): readonly unknown[] {
	return typeof view === "object" && view !== null && "entries" in view && Array.isArray(view.entries)
		? view.entries
		: [];
}
