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

export const ANCHOR = "Read this sentence while the reply continues.";
export const END = "Verified at the cutover.";
export const STREAM = "Show the cutover steps.";
export const LONG = "Show the full migration log.";
export const COUNT = 200;
export function chunk(i: number) {
	const line = `${i.toString().padStart(3, "0")} | Verify all entries before swapping the tables. `.padEnd(97, "x");
	return `${line}\n\n`;
}

export const OVERFLOW = "Send an oversized answer.";
export const EMPTY = "Return an empty completion.";
export const INTERRUPTED = "Fail after one sentence.";

export const TABLE = "Show a table in stages.";
