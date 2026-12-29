import { defineFacet } from "@earendil-works/pi-roam/v1";
import {
	createAssistantMessageEventStream,
	fauxAssistantMessage,
	fauxProvider,
} from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import {
	FixtureProvider,
	MAIN_ANSWER,
	MAIN_QUESTION,
	SIDE_ANSWER,
	SIDE_QUESTION,
	STOP_PREFIX,
	STOP_QUESTION,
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
						if (transcript.includes(STOP_QUESTION)) {
							return pausedReply(options?.signal);
						}
						const answer = transcript.includes(SIDE_QUESTION)
							? input.messages.some((m) => m.role === "system" && (m.toolsAdded?.length ?? 0) > 0)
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
	partial.content = [{ type: "text", text: STOP_PREFIX }];
	stream.push({ type: "text_delta", contentIndex: 0, delta: STOP_PREFIX, partial });
	if (signal?.aborted) abort();
	else signal?.addEventListener("abort", abort, { once: true });
	return stream;
}
