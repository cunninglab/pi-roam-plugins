import { type Context, contribute, defineFacet, withTicks } from "@earendil-works/pi-roam/v1";
import { ContextToolsKind } from "@earendil-works/pi-roam/v1/context";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	type Agent,
	AssistantEntry,
	CODEMODE_TOOL_NAME,
	CompactionEntry,
	CompactionTask,
	defineExtension,
	type EntryRecord,
	GenerationTask,
	type HookApi,
	hook,
	InboxDoc,
	LiveDoc,
	type Message,
	NestedCallDoc,
	ResetEntry,
	SystemEntry,
	section,
	type ToolExecutionResult,
	type ToolHookCall,
	ToolResultEntry,
	ToolTask,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	type HeldThing,
	HeldThings,
	type Holding,
	SessionHarness,
	SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { metered } from "./meter.ts";
import { focusPlugin } from "./plugin.ts";
import { bashReceipt, draft, EDIT, entry, notePrefix, object, working } from "./view.ts";

const offered = (agent: Agent, name: string) => agent.tools.some((t) => t.name === name);

// Filter positional changes too. Some adapters declare tools in input items, not body.tools.
function declarations(message: Message, direct: (tool: { name: string }) => boolean): Message {
	if (message.role !== "system") return message;
	const { toolsAdded, toolsRemoved, ...base } = message;
	const added = toolsAdded?.filter(direct);
	const removed = toolsRemoved?.filter(direct);
	return {
		...base,
		...(added?.length ? { toolsAdded: added } : {}),
		...(removed?.length ? { toolsRemoved: removed } : {}),
	};
}

function editing(call: ToolHookCall): boolean {
	const code = call.arguments.code;
	if (call.parent || call.name !== CODEMODE_TOOL_NAME || typeof code !== "string") return false;
	const [first, second] = code.split("\n", 2);
	return (first?.trimStart().startsWith("// @options:") ? second : first)?.trim() === "// @focus";
}

// Catch an omitted marker before the sample runs a command and then loses its store writes.
// Skip ambiguous prefixes (local ctx, templates, continued strings or block comments).
function unmarkedSpread(code: string) {
	const spread = /^[ \t]*return\s*\{\s*keep\s*:\s*\[\s*\.\.\.ctx\b/m.exec(code);
	if (!spread) return false;
	const prefix = code.slice(0, spread.index);
	if (/\bctx\b/.test(code.slice(spread.index + spread[0].length))) return false;
	return prefix.includes("tools.bash(") && !/\bctx\b|`|\\[\r\n]|\/\*/.test(prefix);
}

function soleEdit(record: EntryRecord | undefined) {
	const message = record?.model?.[0];
	if (record?.kind !== AssistantEntry.kind || message?.role !== "assistant") return undefined;
	const calls = message.content.filter((part) => part.type === "toolCall");
	return calls.length === 1 && calls[0] && editing(calls[0]) ? calls[0] : undefined;
}

function ranBash(details: unknown, command: string): boolean {
	if (!object(details) || !Array.isArray(details.calls)) return false;
	return details.calls.some((row: unknown) => {
		if (!object(row) || row.name !== "bash" || row.status !== "ok" || typeof row.args !== "string") return false;
		try {
			const args: unknown = JSON.parse(row.args);
			return object(args) && args.command === command;
		} catch {
			// Truncated native argument previews are not complete JSON.
			return false;
		}
	});
}

// NestedCallDoc retires with the script. Bind the position to the selected note in case a later hook changes it.
async function confirmBash(details: ToolExecutionResult["details"], keep: unknown[], api: HookApi, context: Context) {
	if (!object(details) || !Array.isArray(details.calls)) return details;
	const [row, another] = details.calls.filter((item: unknown) => object(item) && item.name === "bash");
	if (another || !object(row) || typeof row.id !== "number") return details;
	const nested = await api.snapshot(NestedCallDoc, api.taskId, `c${row.id}`, context);
	const out = nested?.result?.structuredOutput;
	if (!object(out) || out.truncated !== false || typeof out.output !== "string" || typeof out.exitCode !== "number")
		return details;
	const focusBash = bashReceipt(keep, out.output, out.exitCode);
	return focusBash ? { ...details, focusBash } : details;
}

function repeatsPreviousEdit(entries: readonly EntryRecord[], parentId: string, command: string): boolean {
	const [current, next] = entries;
	if (!current || soleEdit(current)?.id !== parentId) return false;
	// The host can summarize and rebuild the prompt before the next assistant action.
	let start = next?.kind === SystemEntry.kind && next.byTaskId === current.byTaskId ? 2 : 1;
	if (entries[start]?.kind === CompactionEntry.kind) start++;
	const [boundary, result, previous] = entries.slice(start, start + 3);
	if (
		!boundary ||
		!result ||
		!previous ||
		[boundary, result, previous].some((e) => e.conversationId !== current.conversationId) ||
		previous.byTaskId === undefined ||
		boundary.byTaskId !== previous.byTaskId ||
		!ToolResultEntry.is(result)
	)
		return false;
	const priorCall = soleEdit(previous);
	const output = result.model?.[0];
	if (!priorCall || output?.role !== "toolResult" || output.isError || output.toolCallId !== priorCall.id)
		return false;
	if (boundary.kind === EDIT) {
		const action = boundary.head === result.id ? "replace" : "omit";
		if (!boundary.edits?.some((edit) => edit.target === result.id && edit.action === action)) return false;
	} else if (ResetEntry.is(boundary) && boundary.head === boundary.id) {
		const note = boundary.model?.[0];
		const keep = draft(result.data?.diagnostics?.length ? output.content.slice(0, -1) : output.content);
		if (typeof keep !== "string" || note?.role !== "user" || note.content !== notePrefix + keep) return false;
	} else return false;
	return ranBash(output.details, command);
}

function canEdit(agent: Agent, holding: Holding | null | undefined): boolean {
	const nearest = holding?.things.get(ContextToolsKind.name)?.at(-1) as HeldThing<typeof ContextToolsKind> | undefined;
	if (!nearest || nearest.ref.state.value.kind !== "live" || !offered(agent, "handoff")) return false;
	const use = withTicks(nearest.ref, "use");
	return use !== undefined && !use.disabled.value.includes("handoff");
}

function guidance(bash: boolean) {
	return [
		"Filter large outputs. With more work ahead, trim stale bulk during the next step. Keep instructions and evidence; skip needless edits.",
		"Edit via codemode alone. Only scripts marked // @focus (first line after any // @options) have ctx and apply keep. Ordered metadata (no meter or current call): {ref,role,chars,tools:[{name,chars}]}. Example:",
		"// @focus",
		'const t=ctx.flatMap(b=>b.tools).at(-1); if(t)t.text="key facts";',
		bash
			? `const r=await tools.bash({command:"…"});\nreturn {keep:[...ctx,\`\${r.exitCode}: \${r.output}\`]};`
			: "return {keep:ctx};",
		'Keep current ctx blocks in any order, each at most once. Add strings, never new objects. .text on results or non-call blocks: summary or sorted [[start,end]] plain-text slices. Return only {keep:array} or {keep:"notes"} (reset).',
	].join("\n");
}

export default defineFacet((host) => {
	contribute(host, focusPlugin.id("access"), (self) => {
		const held = self.registry(HeldThings);
		const session = self.registry(SessionHarness);
		const settings = self.registry(SessionSettings);

		function grants(api: HookApi) {
			const key = conversationKey(api.conversationId);
			const current = settings.value;
			const own = current?.known ? current.conversations.get(key) : undefined;
			return {
				reply: own?.reply !== undefined,
				tools: current?.known && key !== current.main ? own?.tools : undefined,
			};
		}

		function directFor(api: HookApi) {
			const { reply, tools } = grants(api);
			return ({ name }: { name: string }) => {
				if (name === "handoff") return false;
				if (name === "reply") return reply;
				if (tools != null) return tools.includes(name) || (name === CODEMODE_TOOL_NAME && tools.length > 0);
				return name === "bash" || name === CODEMODE_TOOL_NAME;
			};
		}

		self.contribute(HarnessPlugins, [
			defineExtension({
				name: focusPlugin.id("working"),
				sections: [
					section("focus", ({ agent }) =>
						[
							agent.callable.some((t) => t.name === "bash") || offered(agent, "bash")
								? "bash.timeout is seconds. Background: redirect all streams, log status, &. Missing result ≠ retry."
								: "",
							offered(agent, CODEMODE_TOOL_NAME) && offered(agent, "handoff")
								? guidance(agent.callable.some((t) => t.name === "bash"))
								: "",
							"ctx~input/window. prev=last generation; sum*=conversation ledger, possibly partial. Tokens in(incl cache)/out/hit/write, USD. ~=estimate, ?=unknown.",
						]
							.filter(Boolean)
							.join("\n"),
					),
				],
				hooks: [
					hook(GenerationTask, {
						beforeRequest({ messages }, api) {
							const direct = directFor(api);
							return { messages: messages.map((message) => declarations(message, direct)) };
						},
					}),
					hook(GenerationTask, { beforeRequest: metered }),
					hook(CompactionTask, {
						async beforeCompact(_, api, context) {
							// A manual cut can start in the interval between admitting a patch and placing it.
							// Task and entry IDs share the session clock. Check the queue before the committed tail.
							const pending = await api.snapshot(InboxDoc, api.conversationId, context);
							if (pending?.items.some((i) => i.mode === "write" && i.entry.kind === EDIT))
								return { kind: "decline" };
							const conversation = await session.value?.durable.conversation(api.conversationId, context);
							const view = await conversation?.context(context);
							if (view?.entries.some((e) => e.kind === EDIT && e.id > api.taskId)) return { kind: "decline" };
						},
					}),
					hook(GenerationTask, {
						async afterTools(assistant, results, api, context) {
							if (results.length !== 1) return;
							const result = results[0]!;
							const call = soleEdit(await api.entry(AssistantEntry, assistant, context));
							if (!call) return;
							const record = await api.entry(ToolResultEntry, result, context);
							const output = record?.model?.[0];
							if (output?.role !== "toolResult" || output.isError || output.toolCallId !== call.id) return;
							// Durable appends one diagnostic block after afterTool. Only a nested warning leaves the draft intact.
							const diagnostics = record?.data.diagnostics ?? [];
							if (diagnostics.some((d) => d.code !== "nested_output_truncated" || d.severity !== "warn")) return;
							const keep = draft(diagnostics.length ? output.content.slice(0, -1) : output.content);
							if (!Array.isArray(keep)) return;
							const c = await session.value?.durable.conversation(api.conversationId, context);
							if (!c) return;
							const view = await c.context(context, { at: result });
							const now = api.now();
							const plan = working(view, assistant)?.project(keep, now, output.details);
							const agent = await c.agent(context);
							if (!plan || !offered(agent, CODEMODE_TOOL_NAME) || !canEdit(agent, held.value)) return;
							await c.commit(async (tx) => {
								const task = await tx.task(api.taskId);
								if (!task || task.abortRequested || task.state.status === "terminal") return;
								const live = await tx.doc(LiveDoc, c.id);
								const pending = await tx.doc(InboxDoc, c.id);
								const writes = pending.items.filter((i) => i.mode === "write");
								if (writes.some((w) => w.entry.kind !== CompactionEntry.kind)) return;
								const fence = !!live.compactions?.length || writes.length > 0;
								await c.admit(tx, {
									type: "write",
									requestId: `${EDIT}:${result}`,
									entry: entry(plan, result, now, fence),
								});
							}, context);
						},
					}),
					hook(ToolTask, {
						async beforeTool(call, api, context) {
							if (call.parent) {
								const command = call.arguments.command;
								if (call.name === "bash" && typeof command === "string") {
									const { items } = await api.entries({}, 6, undefined, context);
									if (
										items[0]?.conversationId === api.conversationId &&
										repeatsPreviousEdit(items, call.parent.callId, command)
									)
										return {
											block: "The preceding Focus edit already ran this Bash command. It was not run again.",
										};
								}
								return undefined;
							}
							if (!directFor(api)(call)) {
								const { reply, tools } = grants(api);
								if (tools != null)
									return { block: `Direct ${call.name} calls are unavailable to this subagent.` };
								if (reply) return { block: "Direct calls are limited to bash, codemode, and reply." };
								return { block: "Direct calls are limited to bash and codemode." };
							}
							if (editing(call)) {
								if (!canEdit(await api.agent(context), held.value))
									return { block: "Focus requires the native handoff grant." };
								const live = await api.snapshot(LiveDoc, api.conversationId, context);
								if (live?.tools?.length !== 1) return { block: "Run a context change alone. No change made." };
								const c = await session.value?.durable.conversation(api.conversationId, context);
								const view = await c?.context(context);
								const assistant = view?.entries.findLast((e) => AssistantEntry.is(e));
								const blocks = assistant && view && working(view, assistant.id);
								const code = call.arguments.code;
								if (!assistant || typeof code !== "string")
									return { block: "Context unchanged: no complete active view." };
								const lines = code.split("\n");
								const marker = lines[0]?.trimStart().startsWith("// @options:") ? 1 : 0;
								lines[marker] = `const ctx=${JSON.stringify(blocks?.refs)};`;
								return { arguments: { ...call.arguments, code: lines.join("\n") } };
							}
							if (
								call.name === CODEMODE_TOOL_NAME &&
								typeof call.arguments.code === "string" &&
								unmarkedSpread(call.arguments.code)
							)
								return {
									block: "No code ran. Without // @focus there is no ctx. For ordinary work return data directly; for an edit put // @focus first.",
								};
							return undefined;
						},
						async afterTool(call, result, api, context) {
							const header = result.output?.[0];
							if (
								result.isError &&
								!call.parent &&
								call.name === CODEMODE_TOOL_NAME &&
								header?.type === "text" &&
								header.text.startsWith("Script failed\n") &&
								typeof call.arguments.code === "string" &&
								/\bstore\s*\(/.test(call.arguments.code)
							)
								return {
									...result,
									diagnostics: [
										...(result.diagnostics ?? []),
										{
											severity: "warn" as const,
											message:
												"Script failed: store writes were not committed. Prior values may remain. Tool effects are not undone.",
										},
									],
								};
							if (!editing(call) || result.isError) return undefined;
							const reject = (reason: string) => ({
								...result,
								isError: true,
								diagnostics: [
									...(result.diagnostics ?? []),
									{
										severity: "error" as const,
										message: `Context unchanged. ${reason} Script effects remain. Do not repeat commands.`,
									},
								],
							});
							const keep = draft(result.output);
							const conversation = await session.value?.durable.conversation(api.conversationId, context);
							const current = await conversation?.agent(context);
							if (
								keep === undefined ||
								result.control !== undefined ||
								!current ||
								!offered(current, CODEMODE_TOOL_NAME) ||
								!canEdit(current, held.value)
							)
								return reject(
									"Requires handoff access and only {keep: ctx array or nonblank string} within the output limit.",
								);
							if (typeof keep === "string") return { ...result, control: { handoff: notePrefix + keep } };
							const view = await conversation?.context(context);
							const assistant = view?.entries.findLast((e) => AssistantEntry.is(e));
							if (!view || !assistant || !working(view, assistant.id)?.project(keep, api.now()))
								return reject(
									'Use the returned data above. Retry only the edit with fresh ctx blocks (each at most once) and plain strings, e.g. return {keep:[ctx[0],"note"]}. Never construct roles.',
								);
							return {
								...result,
								details: await confirmBash(result.details, keep, api, context),
								output: [
									{
										type: "text",
										text: "Script completed\nContext unchanged if this proposal is visible. Check permissions or conflicting writes. Script effects remain.",
									},
									result.output![1]!,
								],
							};
						},
					}),
				],
			}),
		]);
	});
});
