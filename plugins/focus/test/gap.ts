import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, GenerationTask, hook, InboxDoc } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";

// Start manual compaction after Focus has submitted its edit but before postTools places it.
export default defineFacet((host) => {
	contribute(host, "lab.gap.test", (self) => {
		const session = self.registry(SessionHarness);
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: "lab.gap.hooks",
				hooks: [
					hook(GenerationTask, {
						async afterTools(_, __, api, context) {
							const inbox = await api.snapshot(InboxDoc, api.conversationId, context);
							if (!inbox?.items.some((i) => i.mode === "write" && i.entry.kind === "cunninglab.focus.edit"))
								return;
							const durable = session.value!.durable;
							const c = await durable.conversation(api.conversationId, context);
							if ((await c!.entries({}, 20, undefined, context)).items.some((e) => e.kind === "lab.hold")) {
								await c!.submit({ type: "write", entry: { kind: "lab.admitted" } }, context);
								await new Promise<void>((ok) => {
									if (context.abortSignal?.aborted) return ok();
									const timeout = setTimeout(ok, 10000);
									context.abortSignal?.addEventListener(
										"abort",
										() => {
											clearTimeout(timeout);
											ok();
										},
										{ once: true },
									);
								});
								return;
							}
							const id = await c!.compact("overlap", context);
							await durable.waitForTask(id, context);
							await c!.submit({ type: "input", content: "manual cut requested", whenBusy: "steer" }, context);
						},
					}),
				],
			}),
		]);
	});
});
