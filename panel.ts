import type { Exchange, Reply, Snapshot } from "./contract.ts";
export type Thread = {
	id: string;
	draft: string;
	source: string;
	label: string;
	turns: (Exchange & { id: string })[];
	forkAt?: number;
	run:
		| { kind: "ready" }
		| { kind: "asking"; question: string; text: string }
		| {
				kind: "error";
				question: string;
				text: string;
				status: Exclude<Reply["status"], "idle" | "streaming" | "done">;
		  };
};
export type PanelProps = {
	thread: Thread;
	threads: Thread[];
	snapshot: Snapshot | "loading" | "offline";
	canInsert: boolean;
	focusKey: number;
	select: (id: string) => void;
	create: () => void;
	fork: (index: number) => void;
	remove: () => void;
	refresh: () => void;
	source: (text: string, label: string) => void;
	edit: (draft: string) => void;
	ask: () => void;
	stop: () => void;
	insert: (text: string) => void;
	back: () => void;
};
