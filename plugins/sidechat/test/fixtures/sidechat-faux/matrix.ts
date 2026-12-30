import { defineFacet, int, method, nul, obj, Session, SessionId, str } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	createAssistantMessageEventStream,
	fauxAssistantMessage,
	fauxProvider,
	fauxToolCall,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { FixtureProvider, fixture } from "./contract.ts";

export const Probe = fixture.remote("probe", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { images: int() },
	methods: {
		hold: method(obj({}), nul()),
		resume: method(obj({}), nul()),
		input: method(obj({}), str()),
		calls: method(obj({}), int()),
	},
	ticks: { send: { gives: ["images", "hold", "resume", "input", "calls"] } },
});

function pause(signal?: AbortSignal) {
	const stream = createAssistantMessageEventStream();
	const partial = fauxAssistantMessage("waiting for stop");
	stream.push({ type: "start", partial });
	stream.push({ type: "text_delta", contentIndex: 0, delta: "waiting for stop", partial });
	const abort = () =>
		stream.push({ type: "error", reason: "aborted", error: fauxAssistantMessage("", { stopReason: "aborted" }) });
	if (signal?.aborted) abort();
	else signal?.addEventListener("abort", abort, { once: true });
	return stream;
}

export default defineFacet((host, facet) => {
	thingHarness(facet, FixtureProvider);
	let last = "";
	let calls = 0;
	let gate: ReturnType<typeof Promise.withResolvers<void>> | undefined;
	host.serve(
		Probe,
		(_params, _principal, _admitted, self) => {
			// Pause real native image preparation so the client can revoke access between calls.
			const processor = self.registry(WorkerRuntime).value.images;
			const images = self.writable(0);
			const prepare = processor.prepare.bind(processor);
			processor.prepare = async (...args) => {
				images.set(images.value + 1);
				await gate?.promise;
				return prepare(...args);
			};
			self.open(
				async () => null,
				() => {
					gate?.resolve();
					processor.prepare = prepare;
				},
			);
			return {
				images: () => self.derive([images], ([n]) => n),
				hold: async () => {
					gate = Promise.withResolvers<void>();
					return null;
				},
				resume: async () => {
					gate?.resolve();
					gate = undefined;
					return null;
				},
				input: async () => last,
				calls: async () => calls,
			};
		},
		{ admit: admitBySessionAccess(Probe) },
	);
	facet.contribute(ModelProviderCode, [
		{
			kind: FixtureProvider.name,
			load: async () => {
				const faux = fauxProvider();
				return {
					...faux.provider,
					streamSimple(model, input, options) {
						calls++;
						const results = input.messages.filter((m) => m.role === "toolResult");
						const user = input.messages.find((m) => m.role === "user");
						const answer = (content: Parameters<typeof fauxAssistantMessage>[0]) => {
							faux.setResponses([
								fauxAssistantMessage(content, { stopReason: typeof content === "string" ? "stop" : "toolUse" }),
							]);
							return faux.provider.streamSimple(model, input, options);
						};
						if (typeof user?.content !== "string" || !user.content.startsWith('{"source"')) {
							if (JSON.stringify(input.messages.findLast((m) => m.role === "user")).includes("keep main busy"))
								return pause(options?.signal);
							return answer(
								results.length ? "The ledger test failed." : fauxToolCall("read", { path: "failure.log" }),
							);
						}
						last = JSON.stringify(input);
						const question: string = JSON.parse(user.content).question;
						const tools = input.messages.flatMap((m) =>
							m.role === "system" ? (m.toolsAdded ?? []).map((t) => t.name) : [],
						);
						const path = "src/ledger.ts";
						const image = () => fauxToolCall("read", { path: "badge.png" });
						if (question === "failed" || question === "limit") {
							const stream = createAssistantMessageEventStream();
							const partial = fauxAssistantMessage("old answer");
							stream.push({ type: "start", partial });
							stream.push({ type: "text_delta", contentIndex: 0, delta: "old answer", partial });
							void gate?.promise.then(() => {
								if (question === "limit")
									stream.push({ type: "text_delta", contentIndex: 0, delta: "x".repeat(24001), partial });
								stream.push({
									type: "error",
									reason: "error",
									error: fauxAssistantMessage("", { stopReason: "error" }),
								});
							});
							return stream;
						}
						if (question === "repeat") return answer(fauxToolCall("read", { path }));
						if (!results.length)
							switch (question) {
								case "pause":
									return pause(options?.signal);
								case "move":
									return answer([image(), fauxToolCall("read", { path })]);
								case "blank":
									return answer(
										[14, 15].map((offset) => fauxToolCall("read", { path, offset, limit: 16 - offset })),
									);
								case "partial":
									return answer([
										fauxToolCall("grep_text", { path: "src/closed", query: "hit" }),
										fauxToolCall("grep_text", { path: "src", query: "hit" }),
										fauxToolCall("list_files", { path: "large" }),
										fauxToolCall("grep_text", { path: "large", query: "absent" }),
									]);
								case "inspect":
									return answer([fauxToolCall("read", { path, offset: 2, limit: 2 }), image()]);
								case "batch":
									return answer([
										{ type: "thinking", thinking: "Inspect both sources", thinkingSignature: "signed" },
										{ type: "text", text: "Checking..." },
										fauxToolCall("read", { path }, { id: "call_ledger" }),
										fauxToolCall("read", { path: "src/other.ts" }, { id: "call_other" }),
									]);
								case "search":
									return answer([
										fauxToolCall("list_files", {}),
										fauxToolCall("list_files", { path: "src" }),
										fauxToolCall("grep_text", { query: "ledgerLimit" }),
										fauxToolCall("grep_text", { path, query: "ledgerLimit" }),
									]);
								case "wide":
									return answer(fauxToolCall("grep_text", { path: "long", query: "y" }));
								case "bounds":
									return answer([
										fauxToolCall("read", { path: "many" }),
										fauxToolCall("grep_text", { path: "many", query: "x" }),
										fauxToolCall("grep_text", { path: "long", query: "needle" }),
									]);
								case "escape":
									return answer([
										fauxToolCall("list_files", { path: "../" }),
										fauxToolCall("list_files", { path: "/" }),
										fauxToolCall("grep_text", { path: "link", query: "ledgerLimit" }),
										fauxToolCall("grep_text", { path: "../", query: "ledgerLimit" }),
										fauxToolCall("read", { path: "../outside" }),
										fauxToolCall("grep_text", { query: "" }),
									]);
								case "write":
									return answer([
										fauxToolCall("bash", { command: "echo hacked > src/ledger.ts" }),
										fauxToolCall("write", { path, content: "hacked" }),
										fauxToolCall("edit", { path, edits: [{ oldText: "409", newText: "410" }] }),
									]);
								case "images":
									return answer([image(), image()]);
								case "overflow":
									return answer(Array.from({ length: 17 }, image));
							}
						return answer(JSON.stringify({ tools, results }));
					},
				};
			},
		},
	]);
});
