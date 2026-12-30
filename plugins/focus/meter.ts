import type { Context } from "@earendil-works/pi-roam/v1";
import {
	AssistantEntry,
	type Cursor,
	type GenerationHooks,
	getSystemMessageText,
	type HookApi,
	type Message,
	ToolResultEntry,
	type Usage,
	UsageDoc,
} from "@earendil-works/pi-roam/v1/worker";

import { EDIT, object } from "./view.ts";

function estimatedInputChars(message: Message): number {
	if (message.role === "system")
		return (
			getSystemMessageText(message).length +
			JSON.stringify(message.toolsAdded ?? []).length +
			JSON.stringify(message.toolsRemoved ?? []).length
		);
	if (typeof message.content === "string") return message.content.length;
	let n = 0;
	for (const block of message.content) {
		switch (block.type) {
			case "image":
				n += 4800;
				break;
			case "text":
				n += block.text.length;
				break;
			case "thinking":
				n += block.thinking.length;
				break;
			case "toolCall":
				n += block.name.length + JSON.stringify(block.arguments).length;
				break;
		}
	}
	return n;
}

function figures(rows: readonly Usage[], previous = false): string {
	let input = 0,
		output = 0,
		hits = 0,
		writes = 0,
		usd = 0;
	for (const r of rows) {
		const prompt = r.input + r.cacheRead + r.cacheWrite;
		if (
			prompt > 0 &&
			[r.input, r.output, r.cacheRead, r.cacheWrite].every((n) => Number.isSafeInteger(n) && n >= 0) &&
			(!r.totalTokens || r.totalTokens === prompt + r.output)
		) {
			input += prompt;
			output += r.output;
			hits += r.cacheRead;
			writes += r.cacheWrite;
		}
		if (Number.isFinite(r.cost.total) && r.cost.total > 0) usd += r.cost.total;
	}
	const billed = previous && rows[0]?.cost.totalFromProvider;
	const cost =
		usd > 0 || (billed && rows[0]?.cost.total === 0) ? `${billed ? "" : "~"}${Number(usd.toPrecision(6))}` : "?";
	return `${input ? `${input}/${output}/${hits}/${writes}` : "?"} $${cost}`;
}

async function previous(api: HookApi, context: Context) {
	let receipt = "";
	let truncated = false;
	let cursor: Cursor | undefined;
	do {
		const page = await api.entries({}, 8, cursor, context);
		for (const entry of page.items) {
			if (entry.conversationId !== api.conversationId) return undefined;
			if (entry.kind === EDIT)
				receipt =
					entry.data === "unchanged" || (object(entry.data) && entry.data.unchanged === true)
						? " prior blocks unchanged; tool lengths: tools[i].chars"
						: " edited";
			if (ToolResultEntry.is(entry) && entry.data?.diagnostics?.some((d) => d.code === "nested_output_truncated"))
				truncated = true;
			if (AssistantEntry.is(entry)) {
				const message = entry.model?.[0];
				return message?.role === "assistant" ? { usage: message.usage, receipt, truncated } : undefined;
			}
		}
		cursor = page.next;
	} while (cursor !== undefined);
	return undefined;
}

export const metered: GenerationHooks["beforeRequest"] = async ({ messages }, api, context) => {
	const id = api.conversationId;
	const [agent, ledger, first, prior] = await Promise.all([
		api.agent(context),
		api.snapshot(UsageDoc, id, context),
		api.entries({ order: "ascending" }, 1, undefined, context),
		previous(api, context),
	]);
	const ref = agent.model;
	const capacity = ref && api.models.getModel(ref.provider, ref.modelId)?.contextWindow;
	const started = first.items[0]?.model?.[0]?.timestamp;
	const elapsed = started === undefined ? undefined : api.now() - started;
	const past = ledger ? [...Object.values(ledger.models), ...Object.values(ledger.tools)] : [];
	const summary = `/${capacity || "?"} prev=${figures(prior ? [prior.usage] : [], true)} sum*=${figures(past)} age=${elapsed !== undefined && elapsed >= 0 ? Math.floor(elapsed / 1000) : "?"}s${prior?.truncated ? " nested output truncated" : ""}${prior?.receipt ?? ""}]`;
	const size = messages.reduce((sum, m) => sum + estimatedInputChars(m), 0);
	const text = `\n[ctx~${Math.ceil((size + summary.length + 12) / 3.5)}${summary}`;
	return { messages: [...messages, { role: "user", content: text, timestamp: api.now() }] };
};
