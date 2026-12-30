import { defineFacet, int, obj } from "@earendil-works/pi-roam/v1";
import { defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { defineTool, HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
export default defineFacet((_host, self) =>
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: "lab.report.tool",
			tools: [
				defineTool({
					name: "report",
					direct: true,
					description: "Read a text report.",
					parameters: obj({ lines: int() }),
					replay: "safe",
					execute: async ({ lines }) => ({ output: [{ type: "text", text: "report\n".repeat(lines) }] }),
				}),
			],
		}),
	]),
);
