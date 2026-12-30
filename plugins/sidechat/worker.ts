import { randomUUID } from "node:crypto";
import {
	BACKGROUND_CONTEXT,
	type Context,
	checkValue,
	constant,
	defineFacet,
	deny,
	invalid,
	until,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { conversationId, INPUT_ENTRY, inputAuthor, ModelChoice, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { CodingToolsKind } from "@earendil-works/pi-roam/v1/tools";
import {
	AssistantEntry,
	admitBySessionAccess,
	type Conversation,
	type Cursor,
	defineExtension,
	defineTask,
	type EntryRecord,
	type TaskRuntime,
	ToolResultEntry,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, HeldThings, SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { expandQuestion } from "./commands.ts";
import { type Frame, type Reply, Sidechat, SOURCE_LIMIT, type Source } from "./contract.ts";
import { infer } from "./inference.ts";
import { sidechatPlugin } from "./plugin.ts";
import { readGrant } from "./tools.ts";

type Phase = { phase: "infer" };
type Job = (runtime: TaskRuntime<string, Phase, null, object>, context: Context) => Promise<void>;
const isModelChoice = (value: unknown): value is ModelChoice => checkValue(ModelChoice, value) === undefined;
const admit = admitBySessionAccess(Sidechat);

export default defineFacet((host, facet) => {
	const pending = new Map<string, Job>();
	const task = defineTask<string, Phase, null>({
		name: sidechatPlugin.id("inference"),
		version: 1,
		initial: () => ({ phase: "infer" }),
		phases: {
			infer: async ({ input }, runtime, context) => {
				const run = pending.get(input);
				pending.delete(input);
				await run?.(runtime, context);
				await runtime.commit(
					() => ({ status: "terminal", outcome: { status: "completed", result: null } }),
					context,
				);
			},
		},
		abort: ({ input }, runtime, context) => {
			pending.delete(input);
			return runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context);
		},
	});
	facet.contribute(HarnessPlugins, [defineExtension({ name: sidechatPlugin.id("inference"), tasks: [task] })]);

	host.serve(
		Sidechat,
		({ conversation }, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			const holding = self.registry(HeldThings);
			const worker = self.registry(WorkerRuntime);
			const reply = self.writable<Frame>({ id: null, status: "idle", text: "" });
			const shown = self.derive([reply], ([value]) => value);
			const id = conversationId(conversation);
			let active: { id: string; controller: AbortController } | undefined;
			let disposed = false;
			self.open(
				async () => null,
				() => {
					disposed = true;
					active?.controller.abort();
				},
			);
			const open = async (context: Context) => {
				const value = await until(harness, (value) => value !== undefined, context);
				if (!value || value.closing) throw invalid("args", "Sidechat is unavailable");
				const found = await value.durable.conversation(id, context);
				if (!found) throw invalid("args", "No such conversation");
				return { open: value, found };
			};
			const currentModel = async (found: Conversation, context: Context): Promise<ModelChoice | null> => {
				const value = await until(settings, (entry) => entry !== undefined, context);
				if (!value?.known || value.ended) return null;
				const own = value.conversations.get(conversation);
				if (own?.archived) return null;
				if (own?.model !== undefined) return own.model;
				if (conversation === value.main) return value.model;
				const { model, thinkingLevel } = await found.agent(context);
				const choice = model ? { provider: model.provider, model: model.modelId, thinking: thinkingLevel } : null;
				return isModelChoice(choice) ? choice : null;
			};

			return {
				reply: () => shown,
				snapshot: async (_args, context) => {
					const { found } = await open(context);
					const [entries, model] = await Promise.all([sources(found, context), currentModel(found, context)]);
					return { entries, model };
				},
				ask: async (ask, context): Promise<Reply> => {
					if (active) return { status: "failed", text: "" };
					const controller = new AbortController();
					active = { id: ask.id, controller };
					const asking = withAbortSignal(
						AbortSignal.any([controller.signal, AbortSignal.timeout(180000)]),
						context,
					);
					const key = randomUUID();
					let settled: Reply = { status: "failed", text: "" };
					const interrupted = (): Reply => ({
						status: controller.signal.aborted ? "stopped" : "failed",
						text: settled.text || reply.value.text,
					});
					try {
						reply.set({ id: ask.id, status: "streaming", text: "" });
						const { open: opened, found } = await open(asking);
						pending.set(key, async (runtime, taskContext) => {
							const running = withAbortSignal(
								AbortSignal.any([asking.abortSignal ?? controller.signal, runtime.signal]),
								taskContext,
							);
							const expanded = await expandQuestion(ask.question, conversation, context, running);
							if ("error" in expanded || !expanded.prompt.trim()) {
								settled = {
									status: "failed",
									text: "error" in expanded ? expanded.error : "The expanded prompt is empty.",
								};
								return;
							}
							settled = await infer({
								ask,
								expandedPrompt: expanded.prompt,
								runtime,
								images: worker.value.images,
								grant: () => readGrant(holding.value?.things.get(CodingToolsKind.name)?.at(-1)),
								environment: async (ctx) => {
									const location = await opened.location(conversation, ctx);
									return location && opened.env(location, ctx);
								},
								currentModel: (ctx) => currentModel(found, ctx),
								context: running,
								progress: (value) => {
									if (!disposed && active?.controller === controller) reply.set({ id: ask.id, ...value });
								},
							});
						});
						const job = await opened.durable.commit(
							(tx) =>
								tx.createTask(task, key, {
									ownership: { kind: "conversation" },
									conversationId: id,
									background: true,
									abandonOnRestart: true,
									trace: "root",
								}),
							asking,
						);
						const receipt = await opened.durable.waitForTask(job, asking).catch(async (error: unknown) => {
							if (asking.abortSignal?.aborted)
								await opened.durable.abortTask(
									job,
									withAbortSignal(AbortSignal.timeout(5000), BACKGROUND_CONTEXT),
								);
							throw error;
						});
						if (receipt.state.outcome.status !== "completed") settled = interrupted();
					} catch {
						settled = interrupted();
					} finally {
						pending.delete(key);
						active = undefined;
					}
					if (asking.abortSignal?.aborted) settled = interrupted();
					if (!disposed) {
						try {
							reply.set({ id: ask.id, ...settled });
						} catch {
							/* The remote was sealed before its close ran. */
						}
					}
					return settled;
				},
				stop: async ({ id }) => {
					if (active?.id === id) active.controller.abort();
					return null;
				},
			};
		},
		{
			admit: (params, principal, self) =>
				principal.kind === "person" ? admit(params, principal, self) : constant(deny("Sidechat is for people")),
			untraced: true,
		},
	);
});

function sourceOf(entry: EntryRecord): Source | undefined {
	if (ToolResultEntry.is(entry)) {
		const text = (entry.model ?? [])
			.flatMap((message) =>
				message.role === "toolResult"
					? message.content.flatMap((part) => (part.type === "text" ? [part.text] : []))
					: [],
			)
			.join("\n")
			.replace(/\r\n?/g, "\n")
			.replace(/\t/g, " ")
			.replace(/\p{Cc}/gu, (char) => (char === "\n" ? char : ""))
			.slice(0, Math.min(SOURCE_LIMIT, 4000));
		return text.trim() ? { index: entry.id, role: "toolResult", text } : undefined;
	}
	const person = entry.kind === INPUT_ENTRY && inputAuthor(entry)?.kind === "person";
	if (!person && !AssistantEntry.is(entry)) return undefined;
	const role = person ? "user" : "assistant";
	const parts = (entry.model ?? []).flatMap((message) => {
		if (message.role === "user" && person)
			return saidParts(typeof message.content === "string" ? [] : message.content, entry);
		if (message.role === "assistant" && !person) return message.content.filter((part) => part.type === "text");
		return [];
	});
	const text = parts
		.flatMap((part) => (part.type === "text" ? [part.text] : []))
		.join("\n")
		.slice(0, SOURCE_LIMIT);
	return text.trim() ? { index: entry.id, role, text } : undefined;
}

async function sources(conversation: Conversation, context: Context): Promise<Source[]> {
	const entries: Source[] = [];
	let cursor: Cursor | undefined;
	for (let batch = 0; batch < 4; batch++) {
		const page = await conversation.entries({ order: "descending" }, 48, cursor, context);
		for (const entry of page.items) {
			const source = sourceOf(entry);
			if (source) entries.push(source);
			if (entries.length === 24) return entries.reverse();
		}
		cursor = page.next;
		if (cursor === undefined) break;
	}
	return entries.reverse();
}
