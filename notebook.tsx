import { BACKGROUND_CONTEXT, uuidv7, withCancel } from "@earendil-works/pi-roam/v1";
import { plugin, useHeldEach, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import {
	type ComposerButtonProps,
	type SessionPartProps,
	useOpenConversation,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useRef, useState } from "react";
import { HISTORY_LIMIT, type Reply, Sidechat, type Snapshot, SOURCE_LIMIT } from "./contract.ts";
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
function recent(snapshot: Snapshot): Pick<Thread, "source" | "label"> {
	const parts: string[] = [];
	for (const entry of snapshot.entries.slice(-6).reverse()) {
		const part = `${entry.role === "user" ? "User" : "Assistant"}: ${entry.text}`;
		if (parts.length && [part, ...parts].join("\n\n").length > SOURCE_LIMIT) break;
		parts.unshift(part.slice(0, SOURCE_LIMIT));
	}
	return { source: parts.join("\n\n"), label: parts.length ? { recent: parts.length } : "none" };
}
function finish(thread: Branch, reply: Reply): Branch {
	if (thread.run.kind !== "asking") return thread;
	const { question } = thread.run;
	if (reply.status === "done" && reply.text.trim())
		return {
			...thread,
			turns: [...thread.turns, { id: uuidv7(), question, answer: reply.text }],
			run: { kind: "ready" },
		};
	const { status } = reply;
	return {
		...thread,
		draft: thread.draft || question,
		run: {
			kind: "error",
			question,
			text: reply.text,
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
	const [saved, save] = usePageSlot(notes, part);
	const [initial] = useState(() => {
		const first = blank();
		return { threads: [first], active: first.id };
	});
	const { active, threads } = saved ?? initial;
	const [focusKey, focus] = useState(0);

	const pending = useRef(new Map<string, () => void>());
	const holds = useHeldEach(
		Sidechat,
		threads.map(({ id }) => ({ session, conversation, thread: id })),
		["reply"],
	);
	const index = threads.findIndex((t) => t.id === active);
	const thread = threads[index];
	const held = holds[index];
	const send = held?.kind === "ready" ? held.held.can.send : undefined;
	const data = held?.kind === "ready" ? held.held.data.reply : undefined;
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
					update(active, (t) => ({ ...t, snapshot, ...(t.label ? {} : recent(snapshot)) }));
			},
			() => {
				if (!context.abortSignal?.aborted) update(active, (t) => ({ ...t, snapshot: "offline" }));
			},
		);
		return () => cancel();
	}, [active, loading, send, update]);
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
		pending.current.set(active, () => cancel());
		update(active, (t) => ({ ...t, draft: "", run: { kind: "asking", question, text: "" } }));
		try {
			const result = await send.ask(
				{
					model: info.model,
					question,
					source: thread.source,
					history: thread.turns.slice(-HISTORY_LIMIT).map(({ question, answer }) => ({ question, answer })),
				},
				context,
			);
			update(active, (t) => finish(t, result));
		} catch {
			update(active, (t) => finish(t, { status: "failed", text: "" }));
		} finally {
			pending.current.delete(active);
			cancel();
		}
	}
	function remove() {
		pending.current.get(active)?.();
		save((old) => {
			const rest = (old ?? initial).threads.filter((t) => t.id !== active);
			if (!rest.length) rest.push(blank());
			return { threads: rest, active: rest[0].id };
		});
	}
	const locked = thread.turns.length > 0 || thread.run.kind === "asking";
	const shown =
		thread.run.kind === "asking" && data?.status === "streaming"
			? { ...thread, run: { ...thread.run, text: data.text } }
			: thread;
	return (
		<Panel
			thread={shown}
			threads={threads}
			focusKey={focusKey}
			snapshot={!send && held?.kind !== "loading" ? "offline" : thread.snapshot}
			canInsert={!!binding}
			select={(id) => {
				save((old) => ({ ...(old ?? initial), active: id }));
				focus((i) => i + 1);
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
				void send?.stop(BACKGROUND_CONTEXT).catch(() => pending.current.get(active)?.());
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
