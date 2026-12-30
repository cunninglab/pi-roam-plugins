import { BACKGROUND_CONTEXT, uuidv7, withCancel } from "@earendil-works/pi-roam/v1";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { plugin, useHeld, useHeldEach, useMessages, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import {
	type ComposerButtonProps,
	type SessionPartProps,
	useOpenConversation,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { HISTORY_LIMIT, type Reply, Sidechat, type Snapshot, SOURCE_LIMIT } from "./contract.ts";
import { messages, roleLabel } from "./messages.ts";
import type { PanelProps, Thread } from "./panel.ts";
import { Panel } from "./view.tsx";

type Branch = Thread & { snapshot: PanelProps["snapshot"] };
function blank(text = ""): Branch {
	return {
		id: uuidv7(),
		source: text,
		label: text ? "selection" : null,
		draft: "",
		turns: [],
		run: { kind: "ready" },
		snapshot: "loading",
	};
}
function recent(
	snapshot: Snapshot,
	translate: (key: ReturnType<typeof roleLabel>) => string,
): Pick<Thread, "source" | "label"> {
	const parts: string[] = [];
	for (const entry of snapshot.entries.slice(-6).reverse()) {
		const label = translate(roleLabel(entry.role));
		const part = `${label}: ${entry.text}`;
		if (parts.length && [part, ...parts].join("\n\n").length > SOURCE_LIMIT) break;
		parts.unshift(part.slice(0, SOURCE_LIMIT));
	}
	return { source: parts.join("\n\n"), label: parts.length ? { recent: parts.length } : "none" };
}
function finish(thread: Branch, id: string, reply: Reply): Branch {
	if (thread.run.kind !== "asking" || thread.run.id !== id) return thread;
	const { question } = thread.run;
	if (reply.status === "done" && reply.text.trim())
		return {
			...thread,
			turns: [...thread.turns, { id, question, answer: reply.text }],
			run: { kind: "ready" },
		};
	const { status } = reply;
	return {
		...thread,
		draft: thread.draft || question,
		run: {
			kind: "error",
			id,
			question,
			text: reply.status === "changed" ? "" : reply.text,
			status: status === "idle" || status === "streaming" || status === "done" ? "failed" : status,
		},
	};
}
export type Binding = Pick<ComposerButtonProps, "focus" | "insert"> & { request?: { text: string } };
const notes = plugin("cunninglab.sidechat").pageSlot<{ threads: Branch[]; active: string } | null>("notes", {
	initial: null,
});
export function Notebook({
	session,
	conversation,
	binding,
	part,
}: SessionPartProps & { binding: Binding | undefined; part: string }) {
	const open = useOpenConversation();
	const { t: translate } = useMessages(messages);
	const [saved, save] = usePageSlot(notes, part);
	const [initial] = useState(() => {
		const first = blank();
		return { threads: [first], active: first.id };
	});
	const { active, threads } = saved ?? initial;
	const [focusKey, focus] = useState(0);

	const pending = useRef(new Map<string, () => void>());
	const choice = useHeld(ConversationChoice, { session, conversation }, ["model"]);
	const held = useHeld(Sidechat, { session, conversation, thread: active }, []);
	const send = held.kind === "ready" ? held.held.can.send : undefined;
	const thread = threads[threads.findIndex((item) => item.id === active)];
	const holds = useHeldEach(
		Sidechat,
		threads.filter((item) => item.run.kind === "asking").map((item) => ({ session, conversation, thread: item.id })),
		["reply"],
	);
	useLayoutEffect(() => {
		const progress = new Map<string, string>();
		for (const hold of holds) {
			if (hold.kind !== "ready") continue;
			const { id, text } = hold.held.data.reply;
			if (id) progress.set(id, text);
		}
		if (!progress.size) return;
		save((old) => {
			if (!old) return old;
			let changed = false;
			const next = old.threads.map((item) => {
				if (item.run.kind !== "asking") return item;
				const text = progress.get(item.run.id);
				if (text === undefined || item.run.text === text) return item;
				changed = true;
				return { ...item, run: { ...item.run, text } };
			});
			return changed ? { ...old, threads: next } : old;
		});
	}, [holds, save]);
	const update = useCallback(
		(id: string, change: (t: Branch) => Branch) =>
			save((old) => {
				const state = old ?? initial;
				return { ...state, threads: state.threads.map((t) => (t.id === id ? change(t) : t)) };
			}),
		[initial, save],
	);
	const create = useCallback(
		(text = "") => {
			const added = blank(text);
			save((old) => ({ threads: !old && text ? [added] : [...(old ?? initial).threads, added], active: added.id }));
			focus((i) => i + 1);
		},
		[initial, save],
	);
	useEffect(() => {
		if (!binding?.request) return;
		const { text } = binding.request;
		delete binding.request;
		if (text) create(text);
		else focus((i) => i + 1);
	}, [binding, create]);
	useEffect(() => {
		const calls = pending.current;
		return () => {
			for (const cancel of calls.values()) cancel();
		};
	}, []);
	const loading = thread.snapshot === "loading";
	useEffect(() => {
		if (!loading || !send) return;
		const { context, cancel } = withCancel(BACKGROUND_CONTEXT);
		void send.snapshot({}, context).then(
			(snapshot) => {
				if (!context.abortSignal?.aborted)
					update(active, (t) => ({ ...t, snapshot, ...(t.label ? {} : recent(snapshot, translate)) }));
			},
			() => {
				if (!context.abortSignal?.aborted) update(active, (t) => ({ ...t, snapshot: "offline" }));
			},
		);
		return () => cancel();
	}, [active, loading, send, translate, update]);
	async function ask() {
		const question = thread.draft.trim();
		const info = thread.snapshot;
		if (
			thread.run.kind === "asking" ||
			!question ||
			!send ||
			typeof info === "string" ||
			!info.model ||
			pending.current.has(active)
		)
			return;
		const { context, cancel } = withCancel(BACKGROUND_CONTEXT);
		const id = uuidv7();
		pending.current.set(active, cancel);
		update(active, (t) => ({ ...t, draft: "", run: { kind: "asking", id, question, text: "" } }));
		try {
			const result = await send.ask(
				{
					id,
					model: info.model,
					question,
					source: thread.source,
					history: thread.turns.slice(-HISTORY_LIMIT).map(({ question, answer }) => ({ question, answer })),
				},
				context,
			);
			update(active, (t) => finish(t, id, result));
		} catch {
			update(active, (t) => finish(t, id, { status: "failed", text: "" }));
		} finally {
			pending.current.delete(active);
			cancel();
		}
	}
	function remove() {
		focus((i) => i + 1);
		pending.current.get(active)?.();
		save((old) => {
			const rest = (old ?? initial).threads.filter((t) => t.id !== active);
			if (!rest.length) rest.push(blank());
			return { threads: rest, active: rest[0].id };
		});
	}
	const locked = thread.turns.length > 0 || thread.run.kind === "asking";
	return (
		<Panel
			where={{ workspace: session, session, conversation }}
			thread={thread}
			modelHint={choice.kind === "ready" ? choice.held.data.model?.model : undefined}
			threads={threads}
			focusKey={focusKey}
			snapshot={send ? thread.snapshot : held.kind === "loading" ? "loading" : "offline"}
			canInsert={!!binding}
			select={(id, focusInput) => {
				save((old) => ({ ...(old ?? initial), active: id }));
				if (focusInput) focus((i) => i + 1);
			}}
			create={() => create()}
			fork={(index) => {
				const added: Branch = {
					...blank(),
					source: thread.source,
					label: thread.label,
					snapshot: thread.snapshot,
					turns: thread.turns.slice(0, index + 1),
					forkAt: index + 1,
				};
				save((old) => ({ threads: [...(old ?? initial).threads, added], active: added.id }));
				focus((i) => i + 1);
			}}
			remove={remove}
			refresh={(modelOnly) =>
				update(active, (t) => ({
					...t,
					snapshot: "loading",
					...(locked || modelOnly ? {} : { source: "", label: null }),
				}))
			}
			source={(source, label) => {
				if (!locked) update(active, (t) => ({ ...t, source, label }));
			}}
			edit={(draft) => update(active, (t) => ({ ...t, draft }))}
			ask={() => void ask()}
			stop={() => {
				if (thread.run.kind !== "asking") return;
				const cancel = pending.current.get(active);
				if (!send) cancel?.();
				else void send.stop({ id: thread.run.id }, BACKGROUND_CONTEXT).catch(() => cancel?.());
			}}
			insert={(text) => {
				binding?.insert(text);
				open?.(conversation);
			}}
			back={() => {
				open?.(conversation);
				binding?.focus();
			}}
		/>
	);
}
