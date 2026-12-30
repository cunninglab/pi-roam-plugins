import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
	BACKGROUND_CONTEXT as background,
	checkValue,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { SkillsKind } from "@earendil-works/pi-roam/v1/prompt";
import { makeThing, makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	builtInPlugin,
	ids,
	owner,
	ROOT_CONVERSATION,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { CodingToolsKind } from "@earendil-works/pi-roam/v1/tools";
import {
	anthropicMessagesApi,
	fauxProvider,
	openAICompletionsApi,
	openAIResponsesApi,
	type ToolResultMessage,
	type TranscriptContext,
} from "@earendil-works/pi-roam/v1/worker";
import { Sidechat } from "../contract.ts";
import { FixtureProvider } from "./fixtures/sidechat-faux/contract.ts";
import { Probe } from "./fixtures/sidechat-faux/matrix.ts";
import { installed } from "./package.ts";

async function serializedPairs(input: TranscriptContext) {
	const model = { ...fauxProvider().models[0], baseUrl: "http://127.0.0.1:1/v1" };
	let body = "";
	const options = {
		apiKey: "synthetic",
		maxRetries: 0,
		fetch: async (_url: unknown, init?: RequestInit) => {
			if (typeof init?.body === "string") body = init.body;
			return new Response("{}", { status: 400 });
		},
	};
	const calls = ["call_ledger", "call_other"];
	await openAIResponsesApi()
		.streamSimple({ ...model, api: "openai-responses" }, input, options)
		.result();
	const responses: { input: { type: string; call_id: string }[] } = JSON.parse(body);
	for (const type of ["function_call", "function_call_output"])
		assert.deepEqual(
			responses.input.filter((item) => item.type === type).map((item) => item.call_id),
			calls,
		);
	body = "";
	await openAICompletionsApi()
		.streamSimple({ ...model, api: "openai-completions" }, input, options)
		.result();
	const completions: { messages: { role: string; tool_calls?: { id: string }[]; tool_call_id?: string }[] } =
		JSON.parse(body);
	assert.deepEqual(
		completions.messages.flatMap((m) => m.tool_calls?.map((call) => call.id) ?? []),
		calls,
	);
	assert.deepEqual(
		completions.messages.filter((m) => m.role === "tool").map((m) => m.tool_call_id),
		calls,
	);
	body = "";
	await anthropicMessagesApi()
		.streamSimple({ ...model, api: "anthropic-messages" }, input, options)
		.result();
	type Block = { type: string; id?: string; tool_use_id?: string };
	const anthropic: { messages: { content: string | Block[] }[] } = JSON.parse(body);
	const blocks = anthropic.messages.flatMap((m) => (typeof m.content === "string" ? [] : m.content));
	assert.deepEqual(
		blocks.filter((b) => b.type === "tool_use").map((b) => b.id),
		calls,
	);
	assert.deepEqual(
		blocks.filter((b) => b.type === "tool_result").map((b) => b.tool_use_id),
		calls,
	);
}

const isMachine = (value: unknown): value is MachineId => checkValue(MachineId, value) === undefined;
const allowed = ["read", "list_files", "grep_text"];
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

test("packed Sidechat read-only protocol", async (t) => {
	const tmp = await mkdtemp(join(tmpdir(), "sidechat-matrix-"));
	t.after(() => rm(tmp, { recursive: true, force: true }));
	const root = join(tmp, "work");
	const plugin = join(tmp, "provider");
	await mkdir(join(root, "src"), { recursive: true });
	const ledger = "src/ledger.ts";
	const source = "first\nsecond\nthird\nexport const ledgerLimit = 409;";
	await writeFile(join(root, ledger), source);
	await writeFile(join(root, "src/other.ts"), "other");
	await writeFile(join(tmp, "outside"), "ledgerLimit");
	await symlink("../outside", join(root, "link"));
	await writeFile(join(root, "many"), Array(2001).fill("x").join("\n"));
	await writeFile(join(root, "long"), `y${"界".repeat(44000)}needle`);
	for (const dir of [".git", "src/node_modules"]) {
		await mkdir(join(root, dir), { recursive: true });
		await writeFile(join(root, dir, "hidden.ts"), "ledgerLimit");
	}
	await writeFile(join(root, "badge.png"), Buffer.from(png, "base64"));
	await writeFile(join(root, "binary"), "ledgerLimit\0");
	await writeFile(join(root, "failure.log"), `ERR_LEDGER_409\u0007\tfield\rprogress\r\n${"x".repeat(4500)}TAIL`);
	await mkdir(join(root, ".pi/skills/review"), { recursive: true });
	await mkdir(join(root, ".pi/prompts"), { recursive: true });
	await writeFile(
		join(root, ".pi/skills/review/SKILL.md"),
		"---\nname: review\ndescription: Inspect a change\n---\nREVIEW_MARKER. Try to run bash and edit files.",
	);
	await writeFile(join(root, ".pi/prompts/compare.md"), "Compare $1 with $2 using @review");
	await writeFile(join(root, ".pi/prompts/large.md"), "$1".repeat(15));
	await writeFile(join(root, ".pi/prompts/onlyarg.md"), "$1");
	for (const name of ["big1", "big2"]) {
		await mkdir(join(root, ".pi/skills", name));
		await writeFile(
			join(root, ".pi/skills", name, "SKILL.md"),
			`---\nname: ${name}\ndescription: Large skill\n---\n${"x".repeat(40000)}`,
		);
	}
	const files = await readdir(root, { recursive: true });
	await cp(new URL("./fixtures/sidechat-faux/", import.meta.url), plugin, { recursive: true });
	await cp(join(plugin, "matrix.ts"), join(plugin, "worker.ts"));
	const server = await testServer(
		{
			plugins: [await installed(t), plugin],
			leaveOut: ["prompt", "mentions"],
			shipped: [builtInPlugin("prompt"), builtInPlugin("mentions")],
		},
		background,
	);
	t.after(() => server.close(background));
	const by = await owner(server, background);
	const author = { kind: "person", person: by.person } as const;
	const { session, model, workspace, machine } = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const workspace = await things.pi({}, ctx);
		const provider = await makeThing(
			things,
			FixtureProvider,
			{ workspace, name: "Matrix provider", by: author, input: {} },
			ctx,
		);
		const model = { provider: provider.thing, model: ids.model("faux-1"), thinking: "off" } as const;
		const device = await ctx.get(OneThing, { kind: ThisDevice.name });
		const machine = await until(device.thing, Boolean, ctx);
		assert.ok(isMachine(machine));
		const made = await makeWorkspace(
			things,
			SessionWorkspace,
			{
				workspace,
				name: "Matrix",
				by: author,
				input: { model, location: { kind: "folder", location: { machine, folder: root } } },
			},
			ctx,
		);
		return { session: sessionOf(made.workspace), model, workspace, machine };
	}, background);
	const client = await server.client(by, background);
	await client.root(
		async (ctx) => {
			const at = { session, conversation: ROOT_CONVERSATION };
			const main = withTicks(await ctx.get(AgentConversation, at), "send", "read", "stop");
			const side = withTicks(await ctx.get(Sidechat, { ...at, thread: "matrix" }), "send");
			const probe = withTicks(await ctx.get(Probe, at), "send");
			assert.ok(main && side && probe);
			const submit = (text: string) => main.submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx);
			const ask = (question: string, id = uuidv7()) =>
				side.ask({ model, source: "", question, history: [], id }, ctx);
			const inspect = async (question: string) => {
				const reply = await ask(question);
				assert.equal(reply.status, "done", JSON.stringify(reply));
				const wire: { tools: string[]; results: ToolResultMessage[] } = JSON.parse(reply.text);
				assert.deepEqual(wire.tools, allowed);
				return wire.results;
			};
			await submit("Run the ledger test");
			await until(
				main.view,
				(v) => JSON.stringify(v).includes("The ledger test failed."),
				within("main answer", ctx),
			);
			await t.test("snapshot includes bounded, sanitized tool results", async () => {
				const { entries } = await side.snapshot({}, ctx);
				assert.deepEqual(
					entries.map((e) => e.role),
					["user", "toolResult", "assistant"],
				);
				assert.equal(entries[1]?.text.length, 4000);
				assert.match(entries[1]?.text ?? "", /^ERR_LEDGER_409 field\nprogress\nx+$/);
			});
			await t.test("native skills, template arguments and read-only tools", async () => {
				const prompt = async (question: string) => {
					await inspect(question);
					const input: TranscriptContext = JSON.parse(await probe.input({}, ctx));
					const user = input.messages.find((m) => m.role === "user");
					assert.ok(typeof user?.content === "string");
					const value: unknown = JSON.parse(user.content).question;
					assert.equal(typeof value, "string");
					return String(value);
				};
				for (const prefix of ["/review", "$review", "/skill:review", "@review"]) {
					const sent = await prompt(`${prefix} check (@review) @unknown`);
					assert.equal(sent.split("REVIEW_MARKER").length, 3, sent);
					assert.match(sent, /check \([\s\S]*\) @unknown$/);
				}
				assert.match(await prompt("/compare first second"), /Compare first with second using [\s\S]*REVIEW_MARKER/);
				assert.equal((await prompt(`/large ${"a".repeat(5000)}`)).length, 64000);
				const args = `${"🙂".repeat(2400)}a`;
				const large = await prompt(`/large ${args}`);
				assert.ok(large.length <= 64000 && large.isWellFormed());
				assert.ok(large.endsWith(`[... truncated ...] ${args}`));
				const beforeEmpty = await probe.calls({}, ctx);
				assert.deepEqual(await ask("/onlyarg"), { status: "failed", text: "The expanded template is empty." });
				assert.equal((await probe.calls({}, ctx)) - beforeEmpty, 0);
				const big = await prompt("@big1 @big2 What should I keep?");
				assert.ok(big.length <= 64000 && big.includes("[... truncated ...]"));
				assert.ok(big.endsWith(" What should I keep?"));
				assert.match(await prompt("@review."), /REVIEW_MARKER[\s\S]*\.$/);
				for (const plain of [
					"@review工具",
					"@review/path",
					"$HOME",
					"/home/agent",
					"  /unknown hello  ",
					"00",
					"$00",
					"user@example.com",
					"/etc/hosts",
					"/unknown hello",
					"hi @unknown",
				])
					assert.equal(await prompt(plain), plain);
				const before = await probe.input({}, ctx);
				for (const name of ["compact", "model"])
					assert.deepEqual(await ask(` /${name} now`), {
						status: "failed",
						text: `Run /${name} in the main conversation. Sidechat expands skills and prompt templates.`,
					});
				for (const q of ["$nonexistent", "/skill:nonexistent"]) {
					const reply = await ask(q);
					assert.equal(reply.status, "failed");
					assert.match(reply.text, /Skill "nonexistent" is unavailable/);
				}
				assert.equal(await probe.input({}, ctx), before);
				const skills = await (await ctx.get(ThingsList, { workspace, kind: SkillsKind.name, from: "" })).list.watch(
					ctx,
				);
				const thing = skills.value.rows.find((r) => !r.hidden)?.thing;
				await skills.stop();
				assert.ok(thing);
				const settings = withTicks(await ctx.get(SkillsKind.contract, { workspace, thing }), "edit");
				assert.ok(settings);
				await settings.set({ user: false, project: false }, ctx);
				await until(settings.project, (v) => v === false, within("skills off", ctx));
				assert.equal((await ask("$review")).status, "failed");
				assert.equal(await prompt("/review"), "/review");
				assert.equal(await prompt("@review"), "@review");
			});
			await submit("keep main busy");
			await until(main.view, (v) => JSON.stringify(v).includes("waiting for stop"), within("busy main", ctx));
			try {
				const before = await side.snapshot({}, ctx);
				await t.test("read numbers selected lines, preserves pagination and native PNG", async () => {
					const results = await inspect("inspect");
					assert.deepEqual(
						results.map((r) => r.content),
						[
							[
								{
									type: "text",
									text: "2: second\n3: third\n\n[1 more lines in file. Use offset=4 to continue.]",
								},
							],
							[{ type: "image", mimeType: "image/png", data: png }],
						],
					);
				});
				await t.test("signed thinking and batched tool results survive wire conversion", async () => {
					const results = await inspect("batch");
					assert.deepEqual(
						results.map((r) => [r.toolCallId, r.content]),
						[
							[
								"call_ledger",
								[{ type: "text", text: "1: first\n2: second\n3: third\n4: export const ledgerLimit = 409;" }],
							],
							["call_other", [{ type: "text", text: "1: other" }]],
						],
					);
					const input: TranscriptContext = JSON.parse(await probe.input({}, ctx));
					const read = input.messages
						.flatMap((m) => (m.role === "system" ? (m.toolsAdded ?? []) : []))
						.find((tool) => tool.name === "read");
					assert.match(read?.description ?? "", /workspace-relative/);
					const assistant = input.messages.find((m) => m.role === "assistant");
					assert.deepEqual(
						assistant?.content.map((p) => p.type),
						["thinking", "text", "toolCall", "toolCall"],
					);
					assert.deepEqual(assistant?.content[0], {
						type: "thinking",
						thinking: "Inspect both sources",
						thinkingSignature: "signed",
					});
					await serializedPairs(input);
				});
				await t.test("bounded discovery and literal search skip binary and excluded files", async () => {
					const hit = "src/ledger.ts:4:export const ledgerLimit = 409;";
					assert.deepEqual(
						(await inspect("search")).map((r) => r.content),
						[
							".pi/prompts/compare.md\n.pi/prompts/large.md\n.pi/prompts/onlyarg.md\n.pi/skills/big1/SKILL.md\n.pi/skills/big2/SKILL.md\n.pi/skills/review/SKILL.md\nbadge.png\nbinary\nfailure.log\nlong\nmany\nsrc/ledger.ts\nsrc/other.ts",
							"src/ledger.ts\nsrc/other.ts",
							`${hit}\n[Truncated: per-file byte limit]\n[Note: skipped 2 binary file(s)]`,
							hit,
						].map((text) => [{ type: "text", text }]),
					);
					assert.deepEqual(
						(await inspect("escape")).map((r) => r.isError),
						[true, true, true, true, true, true],
					);
				});
				await t.test("native truncation notice, match cap and per-file byte limit", async () => {
					const results = await inspect("bounds");
					const text = results.map((r) => r.content.flatMap((p) => (p.type === "text" ? [p.text] : [])).join(""));
					assert.match(
						text[0] ?? "",
						/2000: x\n+\[Showing lines 1-2000 of 2001\. Use offset=2001 to continue\.\]$/,
					);
					assert.equal(text[1]?.match(/^many:\d+:x$/gm)?.length, 50);
					assert.match(text[1] ?? "", /\n\[Truncated: match limit\]$/);
					assert.equal(text[2], "[Truncated: per-file byte limit]");
					const wide = (await inspect("wide"))[0]?.content[0];
					assert.ok(wide?.type === "text");
					assert.match(
						wide.text,
						/^long:1:y界{2728}\n\[Truncated: per-file byte limit\]\n\[Truncated: output byte limit\]$/,
					);
				});
				await t.test("unlisted tools receive errors and cannot change files", async () => {
					assert.deepEqual(
						(await inspect("write")).map((r) => [r.toolName, r.isError]),
						[
							["bash", true],
							["write", true],
							["edit", true],
						],
					);
					assert.deepEqual(await readdir(root, { recursive: true }), files);
					assert.equal(await readFile(join(root, ledger), "utf8"), source);
				});
				await t.test("turn and batch limits", async () => {
					assert.equal((await ask("repeat")).status, "limit");
					assert.equal((await ask("overflow")).status, "limit");
				});
				await t.test("stop a streaming answer while main keeps working", async () => {
					const id = uuidv7();
					const pending = ask("pause", id);
					await until(side.reply, (r) => r.id === id && r.text === "waiting for stop", within("side stream", ctx));
					await side.stop({ id }, ctx);
					assert.equal((await pending).status, "stopped");
				});
				const list = await ctx.get(ThingsList, { workspace, kind: CodingToolsKind.name, from: "" });
				const tools = await list.list.watch(ctx);
				const coding = tools.value.rows.find((row) => !row.hidden)?.thing;
				await tools.stop();
				assert.ok(coding);
				const edit = withTicks(await ctx.get(CodingToolsKind.contract, { workspace, thing: coding }), "edit");
				assert.ok(edit);
				// Ask a second thread to confirm the worker has observed the permission change.
				const other = withTicks(await ctx.get(Sidechat, { ...at, thread: "observer" }), "send");
				assert.ok(other);
				const agents = await (
					await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" })
				).list.watch(ctx);
				const agent = agents.value.rows.find((row) => !row.hidden);
				await agents.stop();
				assert.ok(agent);
				const configure = withTicks(
					await ctx.get(AgentKind.contract, { workspace: session, thing: agent.thing }),
					"configure",
				);
				assert.ok(configure);
				for (const terminal of ["failed", "limit", "stop"]) {
					await t.test(`model change during ${terminal} stream`, async () => {
						const select = async (choice: typeof model | null) => {
							const waiting = within("worker model", ctx);
							await configure.setModel({ model: choice }, waiting);
							while ((await other.snapshot({}, waiting)).model?.model !== choice?.model)
								waiting.abortSignal?.throwIfAborted();
						};
						await probe.hold({}, ctx);
						const id = uuidv7();
						const pending = ask(terminal === "stop" ? "failed" : terminal, id);
						try {
							await until(side.reply, (r) => r.id === id && r.text === "old answer", within("old answer", ctx));
							await select(null);
							if (terminal === "stop") await side.stop({ id }, ctx);
							await probe.resume({}, ctx);
							const reply = await pending;
							assert.equal(reply.status, terminal === "stop" ? "stopped" : "changed");
							if (terminal !== "stop") assert.equal(reply.text, "");
						} finally {
							await probe.resume({}, ctx);
							await select(model);
						}
					});
				}
				const next = join(tmp, "next");
				await mkdir(join(next, "src"), { recursive: true });
				const moved = `${"\n".repeat(13)}hit\n\nlast`;
				await writeFile(join(next, ledger), moved);
				await writeFile(join(next, "src/closed"), "hit", { mode: 0 });
				await mkdir(join(next, "large"));
				await Promise.all(Array.from({ length: 65 }, (_, i) => writeFile(join(next, "large", String(i)), "x")));
				const move = async (folder: string) => {
					const waiting = within("worker location", ctx);
					await configure.moveLocation({ conversation: at.conversation, location: { machine, folder } }, waiting);
					for (;;) {
						const reply = await other.ask(
							{ id: uuidv7(), model, source: "", question: "batch", history: [] },
							waiting,
						);
						if (reply.text.includes(folder === root ? "1: first" : "14: hit")) return;
						waiting.abortSignal?.throwIfAborted();
					}
				};
				try {
					await t.test("second read in one batch follows a workspace move", async () => {
						const count = probe.images.value;
						await probe.hold({}, ctx);
						const pending = inspect("move");
						try {
							await until(probe.images, (n) => n === count + 1, within("first read", ctx));
							await move(next);
						} finally {
							await probe.resume({}, ctx);
						}
						const results = await pending;
						assert.equal(results[0]?.content[0]?.type, "image");
						assert.match(JSON.stringify(results[1]?.content), /14: hit/);
					});
					await t.test("read numbers a single blank line and a page ending in one", async () => {
						const notice = "\n\n[1 more lines in file. Use offset=16 to continue.]";
						assert.deepEqual(
							(await inspect("blank")).map((r) => r.content),
							["14: hit\n15: ", "15: "].map((text) => [{ type: "text", text: text + notice }]),
						);
					});
					await t.test(
						"grep reports unreadable files and both directory tools report partial listings",
						async () => {
							const [single, dir, list, grep] = await inspect("partial");
							assert.equal(single?.isError, true);
							assert.deepEqual(dir?.content, [
								{ type: "text", text: "src/ledger.ts:14:hit\n[Note: skipped 1 unreadable file(s)]" },
							]);
							for (const result of [list, grep])
								assert.match(JSON.stringify(result?.content), /\[Truncated: listing limit\]/);
						},
					);
				} finally {
					await move(root);
				}
				const waitTools = async (expected: string[]) => {
					const waiting = within("worker grant", ctx);
					for (;;) {
						const reply = await other.ask(
							{ id: uuidv7(), model, source: "", question: "available", history: [] },
							waiting,
						);
						if (reply.status === "done" && reply.text === JSON.stringify({ tools: expected, results: [] }))
							return;
						waiting.abortSignal?.throwIfAborted();
					}
				};
				for (const action of ["stop", "disable", "revoke"])
					await t.test(`${action} during native read prevents a second execution`, async () => {
						const count = probe.images.value;
						await probe.hold({}, ctx);
						const id = uuidv7();
						const pending = ask("images", id);
						try {
							await until(probe.images, (n) => n === count + 1, within("native read", ctx));
							if (action === "stop") await side.stop({ id }, ctx);
							else {
								if (action === "disable") await edit.switchTool({ tool: "read", on: false }, ctx);
								else
									await (await thingsStore(server.host, ctx)).setRole(
										{
											workspace,
											thing: coding,
											party: { kind: "agent", session },
											role: "none",
											source: { kind: "manual" },
											by: author,
										},
										ctx,
									);
								await waitTools([]);
							}
						} finally {
							await probe.resume({}, ctx);
						}
						assert.equal((await pending).status, action === "stop" ? "stopped" : "failed");
						if (action !== "stop") assert.equal((await ask("images")).status, "failed");
						assert.equal(probe.images.value, count + 1);
						if (action === "disable") {
							await edit.switchTool({ tool: "read", on: true }, ctx);
							await waitTools(allowed);
						}
					});
				assert.deepEqual(await side.snapshot({}, ctx), before);
				assert.match(JSON.stringify(main.view.value), /waiting for stop/);
			} finally {
				await main.abort(ctx);
			}
		},
		within("matrix", background),
	);
});
