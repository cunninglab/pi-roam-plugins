import {
	arr,
	int,
	method,
	nul,
	obj,
	oneOf,
	Session,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { sidechatPlugin } from "./plugin.ts";

export const SOURCE_LIMIT = 12000;
export const QUESTION_LIMIT = 6000;
export const ANSWER_LIMIT = 24000;
export const HISTORY_LIMIT = 8;
const Source = obj({
	index: int({ min: 1 }),
	role: oneOf("user", "assistant", "toolResult"),
	text: str({ max: SOURCE_LIMIT }),
});
export type Source = Static<typeof Source>;
const Snapshot = obj({ model: union([ModelChoice, nul()]), entries: arr(Source, { max: 24 }) });
export type Snapshot = Static<typeof Snapshot>;
const Exchange = obj({ question: str({ min: 1, max: QUESTION_LIMIT }), answer: str({ min: 1, max: ANSWER_LIMIT }) });
export type Exchange = Static<typeof Exchange>;
const RunId = str({ min: 1, max: 64 });
const Ask = obj({
	id: RunId,
	model: ModelChoice,
	source: str({ max: SOURCE_LIMIT }),
	history: arr(Exchange, { max: HISTORY_LIMIT }),
	question: str({ min: 1, max: QUESTION_LIMIT }),
});
export type Ask = Static<typeof Ask>;
const replyFields = {
	status: oneOf("idle", "streaming", "done", "stopped", "failed", "changed", "limit"),
	text: str({ max: ANSWER_LIMIT }),
};
const Reply = obj(replyFields);
const Frame = obj({ id: union([RunId, nul()]), ...replyFields });
export type Frame = Static<typeof Frame>;
export type Reply = Static<typeof Reply>;
export const Sidechat = sidechatPlugin.remote("thread", {
	version: 3,
	params: { session: SessionId, conversation: ConversationKey, thread: str({ min: 1, max: 64 }) },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { reply: Frame },
	methods: { snapshot: method(obj({}), Snapshot), ask: method(Ask, Reply), stop: method(obj({ id: RunId }), nul()) },
	ticks: { send: { gives: ["reply", "snapshot", "ask", "stop"] } },
});
