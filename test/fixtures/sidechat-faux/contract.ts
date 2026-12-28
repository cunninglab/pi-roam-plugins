import { editor, obj, plugin } from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";

export const fixture = plugin("cunninglab.sidechat-test-provider");
export const FixtureProvider = fixture.thing("faux", {
	implements: ModelProvider,
	version: 2,
	make: { atLeast: editor, for: "people" },
	ticks: {},
	input: obj({}),
});

export const MAIN_QUESTION = "What colour is the example kite?";
export const MAIN_ANSWER = "The example kite is blue.";
export const SIDE_QUESTION = "What is the example about?";
export const SIDE_ANSWER = "It is about a blue kite.";
export const STOP_QUESTION = "Start a response that will not finish.";
export const STOP_PREFIX = "The answer starts here.";
