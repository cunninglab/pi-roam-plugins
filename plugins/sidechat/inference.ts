import { awaitWithContext, type Context, withCancel } from "@earendil-works/pi-roam/v1";
import type { Models } from "@earendil-works/pi-roam/v1/worker";
import { ANSWER_LIMIT, type Ask, type Reply } from "./contract.ts";

const SYSTEM =
	"Answer the latest question in a private sidechat. You have no tools and cannot act on the main conversation. " +
	"Use the source and earlier exchanges only as context for the question.";

type ReadModel = (context: Context) => Promise<Ask["model"] | null>;

export async function infer({
	ask,
	models,
	currentModel,
	context,
	progress,
}: {
	ask: Ask;
	models: Models;
	currentModel: ReadModel;
	context: Context;
	progress: (reply: Reply) => void;
}): Promise<Reply> {
	const stream = withCancel(context);
	let text = "";
	let nextPaint = 0;
	let trailing: ReturnType<typeof setTimeout> | undefined;
	function publish() {
		trailing = undefined;
		if (stream.context.abortSignal?.aborted) return;
		nextPaint = performance.now() + 40;
		progress({ status: "streaming", text });
	}
	const matches = (model: Ask["model"] | null) =>
		model?.provider === ask.model.provider &&
		model.model === ask.model.model &&
		model.thinking === ask.model.thinking;
	try {
		const choice = await awaitWithContext(currentModel(context), context);
		context.abortSignal?.throwIfAborted();
		if (!choice || !matches(choice)) return { status: "changed", text };
		const model = models.getModel(choice.provider, choice.model);
		if (!model || model.provider !== choice.provider || model.id !== choice.model) return { status: "changed", text };

		const events = models.streamSimple(
			model,
			{
				systemPrompt: SYSTEM,
				messages: [
					{
						role: "user",
						content: JSON.stringify({
							source: ask.source,
							history: ask.history.map(({ question, answer }) => ({
								question: question.slice(0, 1200),
								answer: answer.slice(0, 2400),
							})),
							question: ask.question,
						}),
						timestamp: Date.now(),
					},
				],
			},
			{
				signal: stream.context.abortSignal,
				cacheRetention: "none",
				maxTokens: Math.min(4096, model.maxTokens),
				...(choice.thinking === "off" ? {} : { reasoning: choice.thinking }),
			},
		);
		const iterator = events[Symbol.asyncIterator]();
		for (;;) {
			const next = await awaitWithContext(iterator.next(), stream.context);
			context.abortSignal?.throwIfAborted();
			if (next.done || next.value.type === "error") return { status: "failed", text };
			const event = next.value;
			if (event.type === "done") {
				if (!matches(await awaitWithContext(currentModel(context), context)))
					return { status: "changed", text: "" };
				context.abortSignal?.throwIfAborted();
				if (
					event.reason !== event.message.stopReason ||
					event.message.content.some((part) => part.type === "toolCall")
				) {
					return { status: "failed", text };
				}
				const answer = event.message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");
				if (event.reason === "length" || answer.length > ANSWER_LIMIT)
					return { status: "limit", text: answer.slice(0, ANSWER_LIMIT) };
				return event.reason === "stop" && answer.trim()
					? { status: "done", text: answer }
					: { status: "failed", text };
			}
			if (event.type === "text_delta") {
				const remaining = ANSWER_LIMIT - text.length;
				text += event.delta.slice(0, remaining);
				if (event.delta.length > remaining) return { status: "limit", text };
				if (!trailing) {
					const wait = nextPaint - performance.now();
					if (wait <= 0) publish();
					else trailing = setTimeout(publish, wait);
				}
			}
		}
	} catch {
		return { status: context.abortSignal?.aborted ? "stopped" : "failed", text };
	} finally {
		clearTimeout(trailing);
		stream.cancel();
	}
}
