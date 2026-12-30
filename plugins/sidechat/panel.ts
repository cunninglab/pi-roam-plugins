import type { MentionWhere } from "@earendil-works/pi-roam/v1/mentions";
import type { Exchange, Reply, Snapshot, Source } from "./contract.ts";
export type Thread = {
	id: string;
	draft: string;
	source: string;
	label: "selection" | "none" | { recent: number } | Pick<Source, "index" | "role"> | null;
	turns: (Exchange & { id: string })[];
	forkAt?: number;
	run:
		| { kind: "ready" }
		| { kind: "asking"; id: string; question: string; text: string }
		| {
				kind: "error";
				id: string;
				question: string;
				text: string;
				status: Exclude<Reply["status"], "idle" | "streaming" | "done">;
		  };
};
export type PanelProps = {
	where: MentionWhere;
	thread: Thread;
	threads: Thread[];
	snapshot: Snapshot | "loading" | "offline";
	modelHint: string | undefined;
	canInsert: boolean;
	focusKey: number;
	select: (id: string, focusInput: boolean) => void;
	create: () => void;
	fork: (index: number) => void;
	remove: () => void;
	refresh: (modelOnly: boolean) => void;
	source: (text: string, label: Thread["label"]) => void;
	edit: (draft: string) => void;
	ask: () => void;
	stop: () => void;
	insert: (text: string) => void;
	back: () => void;
};
