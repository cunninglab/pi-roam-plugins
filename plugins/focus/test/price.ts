import { defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, GenerationTask, hook } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";

// Faux replaces the response's usage (including its cost) before Durable receives it.
export default defineFacet((_host, self) =>
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: "lab.price.response",
			hooks: [
				hook(GenerationTask, {
					afterResponse({ usage }) {
						usage.cost.totalFromProvider = true;
						usage.cost.total = 0.125;
					},
				}),
			],
		}),
	]),
);
