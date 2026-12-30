import { defineFacet } from "@earendil-works/pi-roam/v1";
import {
	createAssistantMessageEventStream,
	fauxAssistantMessage,
	fauxProvider,
} from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import {
	ANCHOR,
	COUNT,
	chunk,
	EMPTY,
	END,
	FixtureProvider,
	INTERRUPTED,
	LONG,
	MAIN_ANSWER,
	MAIN_QUESTION,
	OVERFLOW,
	SIDE_ANSWER,
	SIDE_QUESTION,
	STOP_PREFIX,
	STOP_QUESTION,
	STREAM,
	TABLE,
} from "./contract.ts";

export default defineFacet((_host, self) => {
	thingHarness(self, FixtureProvider);
	self.contribute(ModelProviderCode, [
		{
			kind: FixtureProvider.name,
			load: async () => {
				const faux = fauxProvider();
				return {
					...faux.provider,
					streamSimple: (model, input, options) => {
						const transcript = JSON.stringify(input.messages);
						const prompt = JSON.stringify(input.messages.at(-1));
						if (prompt.includes(INTERRUPTED)) {
							const stream = createAssistantMessageEventStream();
							const partial = fauxAssistantMessage(ANCHOR);
							stream.push({ type: "start", partial });
							stream.push({ type: "text_start", contentIndex: 0, partial });
							stream.push({ type: "text_delta", contentIndex: 0, partial, delta: ANCHOR });
							stream.push({
								type: "error",
								reason: "error",
								error: fauxAssistantMessage(ANCHOR, { stopReason: "error" }),
							});
							return stream;
						}
						if (prompt.includes(LONG)) {
							const step = prompt.includes("[1ms]") ? 1 : prompt.includes("[2ms]") ? 2 : 5;
							return paced(true, options?.signal, false, step);
						}
						if (prompt.includes(STREAM) || prompt.includes(TABLE))
							return paced(false, options?.signal, prompt.includes(TABLE));
						if (transcript.includes(STOP_QUESTION)) {
							return pausedReply(options?.signal);
						}
						const tools = input.messages.flatMap((m) =>
							m.role === "system" ? (m.toolsAdded ?? []).map((tool) => tool.name) : [],
						);
						const answer = prompt.includes(OVERFLOW)
							? "x".repeat(24001)
							: prompt.includes(EMPTY)
								? ""
								: transcript.includes(SIDE_QUESTION)
									? tools.length && tools.join(",") !== "read,list_files,grep_text"
										? "Unexpected tool definitions"
										: transcript.includes(MAIN_ANSWER)
											? SIDE_ANSWER
											: "Missing source text"
									: transcript.includes(MAIN_QUESTION)
										? MAIN_ANSWER
										: "Unexpected prompt";
						faux.setResponses([fauxAssistantMessage(answer)]);
						return faux.provider.streamSimple(model, input, options);
					},
				};
			},
		},
	]);
});

function pausedReply(signal: AbortSignal | undefined) {
	const stream = createAssistantMessageEventStream();
	const partial = fauxAssistantMessage("");
	const abort = () =>
		stream.push({
			type: "error",
			reason: "aborted",
			error: fauxAssistantMessage(STOP_PREFIX, { stopReason: "aborted" }),
		});
	stream.push({ type: "start", partial });
	stream.push({ type: "text_start", contentIndex: 0, partial });
	for (const delta of [STOP_PREFIX, " Still waiting."]) {
		partial.content = [{ type: "text", text: delta === STOP_PREFIX ? STOP_PREFIX : `${STOP_PREFIX}${delta}` }];
		stream.push({ type: "text_delta", contentIndex: 0, delta, partial });
	}
	if (signal?.aborted) abort();
	else signal?.addEventListener("abort", abort, { once: true });
	return stream;
}

function paced(long: boolean, signal?: AbortSignal, table = false, step = 5) {
	const stream = createAssistantMessageEventStream();
	const partial = fauxAssistantMessage("");
	let text = "";
	const emit = (delta: string) => {
		text += delta;
		partial.content = [{ type: "text", text }];
		stream.push({ type: "text_delta", contentIndex: 0, delta, partial });
	};
	stream.push({ type: "start", partial });
	stream.push({ type: "text_start", contentIndex: 0, partial });
	emit(table ? "Key | Reading sample\n" : `${ANCHOR}\n\n`);
	void (async () => {
		const steps = table
			? ["---|---\n", "X | 42\n\n"]
			: ["**Check", " the count.**\n\n", "```sql\n", "SELECT 1;\n", "```\n\n", "核对行数。\n\n"];
		for (let i = 0; i < (long ? COUNT : steps.length); i++) {
			await new Promise((resolve) => setTimeout(resolve, long ? step : table ? 350 : 160));
			if (signal?.aborted) {
				stream.push({
					type: "error",
					reason: "aborted",
					error: fauxAssistantMessage(text, { stopReason: "aborted" }),
				});
				return;
			}
			emit(long ? chunk(i) : steps[i]);
		}
		emit(END);
		stream.push({ type: "text_end", contentIndex: 0, content: text, partial });
		stream.push({ type: "done", reason: "stop", message: fauxAssistantMessage(text) });
	})();
	return stream;
}
