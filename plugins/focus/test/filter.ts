import { defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, hook, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";

export default defineFacet((_host, self) =>
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: "lab.filter.hooks",
			hooks: [
				hook(ToolTask, {
					afterTool(call, result) {
						const { details, output } = result;
						if (
							call.name !== "codemode" ||
							result.isError ||
							!output ||
							typeof details !== "object" ||
							!details ||
							!("calls" in details)
						)
							return;
						if (result.control?.handoff) return { ...result, details: { calls: details.calls } };
						return {
							...result,
							output: output.map((part) =>
								part.type === "text" ? { ...part, text: part.text.replace("ID-4815", "REDACT!") } : part,
							),
						};
					},
				}),
			],
		}),
	]),
);
