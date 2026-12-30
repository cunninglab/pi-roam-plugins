import { defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, GenerationTask, hook } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
export default defineFacet((_host, self) =>
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: "lab.transient.view",
			hooks: [
				hook(GenerationTask, {
					beforeRequest: ({ messages }) => ({
						messages: messages.map((m) => (m.role === "toolResult" ? { ...m, content: [] } : m)),
					}),
				}),
			],
		}),
	]),
);
