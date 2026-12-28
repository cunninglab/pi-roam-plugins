import { Markdown } from "@earendil-works/elanor-markdown/react";
import {
	AddIcon,
	ArrowBackIcon,
	ArrowUpwardIcon,
	ChevronRightIcon,
	DeleteIcon,
	DownloadIcon,
	RefreshIcon,
	StopCircleIcon,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { type KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { HISTORY_LIMIT, QUESTION_LIMIT } from "./contract.ts";
import { messages } from "./messages.ts";
import type { PanelProps, Thread } from "./panel.ts";
import styles from "./view.module.css";

function Branch({ size = 22 }: { size?: number }) {
	return (
		<svg aria-hidden="true" width={size} height={size} viewBox="0 0 32 32" fill="none" className={styles.branch}>
			<path
				d="M8 24V12m0 8c0-5 3-7 8-7h3c3 0 5-2 5-5"
				stroke="currentColor"
				strokeWidth="1.5"
				strokeLinecap="round"
			/>
			<circle cx="8" cy="8" r="3" stroke="currentColor" strokeWidth="1.5" />
			<circle cx="8" cy="25" r="3" stroke="currentColor" strokeWidth="1.5" fill="var(--sc-node-bg, var(--sc-bg))" />
			<circle cx="24" cy="6" r="3" stroke="currentColor" strokeWidth="1.5" fill="var(--sc-node-bg, var(--sc-bg))" />
		</svg>
	);
}

function composing(event: KeyboardEvent) {
	return event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
}

function modelAddress(_url: string, kind: "link" | "image", safeAddress: string | null) {
	return kind === "image" ? null : safeAddress;
}

function ReplyCard({
	text,
	writing = false,
	fork,
	canInsert,
	insert,
}: Pick<PanelProps, "canInsert" | "insert"> & {
	text: string;
	writing?: boolean;
	fork?: () => void;
}) {
	const { t } = useMessages(messages);
	const content = useRef<HTMLDivElement>(null);
	const [selected, setSelected] = useState("");
	const [feedback, setFeedback] = useState<"" | "copied" | "copyFailed" | "addedToDraft">("");
	const feedbackTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	useEffect(() => {
		const root = content.current;
		if (!root || writing || !canInsert) return;
		const document = root.ownerDocument;
		function updateSelection() {
			const selection = document.getSelection();
			const within =
				selection &&
				!selection.isCollapsed &&
				root?.contains(selection.anchorNode) &&
				root?.contains(selection.focusNode);
			setSelected(within ? selection.toString().trim() : "");
		}
		document.addEventListener("selectionchange", updateSelection);
		return () => document.removeEventListener("selectionchange", updateSelection);
	}, [writing, canInsert]);
	useEffect(() => () => clearTimeout(feedbackTimer.current), []);

	function announce(message: typeof feedback) {
		clearTimeout(feedbackTimer.current);
		setFeedback(message);
		feedbackTimer.current = setTimeout(() => setFeedback(""), 2300);
	}

	async function copy() {
		try {
			await navigator.clipboard.writeText(text);
			if (content.current) announce("copied");
		} catch {
			if (content.current) announce("copyFailed");
		}
	}

	return (
		<div className={styles.reply}>
			<div className={styles.speaker}>
				<Branch size={17} /> {t("title")}
			</div>
			<div ref={content} className={styles.markdown}>
				{text ? (
					<Markdown text={text} writing={writing} urlTransform={modelAddress} />
				) : (
					<span className={styles.thinking}>{t("thinking")}</span>
				)}
			</div>
			{!writing && text && (
				<div className={styles.replyActions}>
					<button type="button" className={styles.textButton} aria-label={t("copyReply")} onClick={copy}>
						{feedback === "copied" ? t("copied") : t("copy")}
					</button>
					<button
						type="button"
						className={styles.textButton}
						aria-label={t("insertReplyLabel")}
						disabled={!canInsert}
						title={canInsert ? t("insertReplyHint") : t("draftUnavailable")}
						onClick={() => {
							insert(text);
							announce("addedToDraft");
						}}
					>
						{t("insertReply")}
					</button>
					{fork && !selected && (
						<button
							type="button"
							className={styles.textButton}
							aria-label={t("branchReply")}
							title={t("branchHint")}
							onClick={fork}
						>
							{t("branchHere")}
						</button>
					)}
					{canInsert && selected && (
						<button
							type="button"
							className={styles.textButton}
							aria-label={t("insertSelectionLabel")}
							onMouseDown={(event) => event.preventDefault()}
							onClick={() => {
								insert(selected);
								announce("addedToDraft");
							}}
						>
							{t("insertSelection")}
						</button>
					)}
					<output className={styles.feedback}>{feedback && t(feedback)}</output>
				</div>
			)}
		</div>
	);
}

function SourcePicker({
	thread,
	snapshot,
	source,
	refresh,
}: Pick<PanelProps, "thread" | "snapshot" | "source" | "refresh">) {
	const { t } = useMessages(messages);
	const entries = typeof snapshot === "string" ? [] : snapshot.entries;
	const locked = thread.turns.length > 0 || thread.run.kind === "asking";
	const { label } = thread;
	const chosen = label && typeof label === "object" && "index" in label ? label.index : undefined;
	function sourceLabel() {
		if (!label) return t("mainConversation");
		if (typeof label === "string") return t(label);
		if ("recent" in label) return t("recent", label.recent);
		return t("sourceMessage", label.role === "user" ? t("person") : t("assistant"), label.index);
	}
	return (
		<details className={styles.source}>
			<summary aria-label={t("threadSource")} className={styles.sourceSummary}>
				<span className={styles.sourceKey}>{t("source")}</span>
				<span className={styles.ellipsis}>{thread.source ? sourceLabel() : t("none")}</span>
				<ChevronRightIcon aria-hidden="true" className={styles.chevron} />
			</summary>
			<div className={styles.sourceBody}>
				{thread.source && (
					<section className={styles.preview} aria-label={t("sourcePreview")}>
						{thread.source}
					</section>
				)}
				{locked ? (
					<p className={styles.note}>{t("sourceFixed")}</p>
				) : (
					<div className={styles.sourceControls}>
						<select
							aria-label={t("chooseSource")}
							value={thread.source ? (chosen ? String(chosen) : "frozen") : "none"}
							onChange={(event) => {
								const value = event.currentTarget.value;
								if (value === "none") source("", "none");
								const entry = entries.find((item) => String(item.index) === value);
								if (entry) source(entry.text, { role: entry.role, index: entry.index });
							}}
						>
							<option value="none">{t("noSource")}</option>
							{thread.source && !chosen && (
								<option value="frozen" disabled>
									{t("currentSource")}
								</option>
							)}
							{entries.map((entry) => (
								<option key={entry.index} value={entry.index}>
									{t(
										"sourceOption",
										entry.role === "user" ? t("person") : t("assistant"),
										entry.text.replace(/\s+/g, " ").trim().slice(0, 64),
									)}
								</option>
							))}
						</select>
					</div>
				)}
				{!locked && (
					<button
						type="button"
						className={styles.textButton}
						disabled={snapshot === "loading"}
						onClick={() => refresh(false)}
						title={t("refreshHint")}
					>
						<RefreshIcon aria-hidden="true" /> {t("refreshSource")}
					</button>
				)}
				<button
					type="button"
					className={styles.textButton}
					disabled={thread.run.kind === "asking" || snapshot === "loading"}
					onClick={() => refresh(true)}
					aria-label={t("refreshModel")}
				>
					{t("refreshModel")}
				</button>
			</div>
		</details>
	);
}

function downloadThread(thread: Thread) {
	const sections = ["Sidechat", thread.source && `Source:\n${thread.source}`];
	for (const turn of thread.turns) sections.push(`Q: ${turn.question}`, `A: ${turn.answer}`);
	if (thread.run.kind !== "ready")
		sections.push(`Q: ${thread.run.question}`, `[${thread.run.kind}] ${thread.run.text}`);
	if (thread.draft) sections.push(`Draft: ${thread.draft}`);
	const a = document.createElement("a");
	const url = URL.createObjectURL(
		new Blob([sections.filter(Boolean).join("\n\n")], { type: "text/plain;charset=utf-8" }),
	);
	a.href = url;
	a.download = "sidechat.txt";
	a.click();
	setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function Panel(props: PanelProps) {
	const { t } = useMessages(messages);
	const { thread, threads, snapshot, canInsert, focusKey, select, create, remove, edit, ask, stop, insert, back } =
		props;
	const composer = useRef<HTMLTextAreaElement>(null);
	const log = useRef<HTMLElement>(null);
	const tabs = useRef<HTMLDivElement>(null);
	const atEnd = useRef(true);
	const isComposing = useRef(false);
	const [confirmId, setConfirmId] = useState<string>();
	const cancel = useRef<HTMLButtonElement>(null);
	const deleteButton = useRef<HTMLButtonElement>(null);
	const id = useId();
	const run = thread.run;
	const busy = run.kind === "asking";

	const canAsk = Boolean(typeof snapshot !== "string" && snapshot.model && thread.draft.trim() && !busy);
	const confirming = confirmId === thread.id;
	const model =
		typeof snapshot === "string"
			? snapshot === "loading"
				? t("loadingModel")
				: t("offline")
			: snapshot.model?.model || t("noModel");

	const focusRequest = useRef(-1);
	const previousThread = useRef("");
	useLayoutEffect(() => {
		if (focusRequest.current !== focusKey) {
			focusRequest.current = focusKey;
			composer.current?.focus({ preventScroll: true });
		}
		const switched = previousThread.current !== thread.id;
		if (switched) {
			previousThread.current = thread.id;
			atEnd.current = true;
			tabs.current
				?.querySelector<HTMLElement>('[aria-selected="true"]')
				?.scrollIntoView({ block: "nearest", inline: "nearest" });
		}
		const element = log.current;
		if (element && atEnd.current && (switched || element.ownerDocument.getSelection()?.isCollapsed !== false))
			element.scrollTop = element.scrollHeight;
	}, [focusKey, thread]);
	useEffect(() => {
		if (confirming) cancel.current?.focus();
	}, [confirming]);

	function chooseThread(next: Thread) {
		setConfirmId(undefined);
		select(next.id);
	}

	function navigateTabs(event: KeyboardEvent<HTMLButtonElement>, index: number) {
		const count = threads.length;
		const target =
			event.key === "ArrowRight"
				? (index + 1) % count
				: event.key === "ArrowLeft"
					? (index + count - 1) % count
					: event.key === "Home"
						? 0
						: event.key === "End"
							? count - 1
							: -1;
		const next = threads[target];
		if (!next) return;
		event.preventDefault();
		event.stopPropagation();
		chooseThread(next);
		tabs.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[target]?.focus({ preventScroll: true });
	}

	function dismissDelete() {
		setConfirmId(undefined);
		deleteButton.current?.focus();
	}

	return (
		<section
			aria-label={t("title")}
			className={styles.panel}
			onKeyDown={(event) => {
				if (event.key !== "Escape" || composing(event) || isComposing.current) return;
				event.preventDefault();
				event.stopPropagation();
				if (confirming) dismissDelete();
				else back();
			}}
		>
			<header className={styles.header}>
				<button type="button" className={styles.iconButton} aria-label={t("back")} title={t("back")} onClick={back}>
					<ArrowBackIcon aria-hidden="true" />
				</button>
				<div className={styles.title}>
					<Branch /> <h2>{t("title")}</h2>
				</div>
				<button
					type="button"
					className={styles.iconButton}
					aria-label={t("download")}
					title={t("download")}
					onClick={() => downloadThread(thread)}
				>
					<DownloadIcon aria-hidden="true" />
				</button>
				<button
					ref={deleteButton}
					type="button"
					className={styles.iconButton}
					aria-label={t("deleteThread")}
					title={t("deleteThread")}
					onClick={() => setConfirmId(thread.id)}
				>
					<DeleteIcon aria-hidden="true" />
				</button>
			</header>
			<div className={styles.tabRow}>
				<div ref={tabs} role="tablist" aria-label={t("threads")} className={styles.tabs}>
					{threads.map((item, index) => {
						const current = item.id === thread.id;
						const name =
							item.turns[item.forkAt ?? 0]?.question ?? (item.run.kind === "asking" ? item.run.question : "");
						const title =
							(item.run.kind === "asking" ? "● " : "") +
							(item.forkAt ? "⑂ " : "") +
							(name.replace(/\s+/g, " ").trim() || t("threadNumber", index + 1));
						return (
							<button
								key={item.id}
								type="button"
								role="tab"
								id={`${id}-${index}`}
								aria-selected={current}
								aria-controls={`${id}-thread`}
								tabIndex={current ? 0 : -1}
								className={styles.tab}
								title={title}
								onClick={() => chooseThread(item)}
								onKeyDown={(event) => navigateTabs(event, index)}
							>
								<span className={styles.ellipsis}>{title}</span>
							</button>
						);
					})}
				</div>
				<button
					type="button"
					className={styles.iconButton}
					aria-label={t("newThread")}
					title={t("newThread")}
					onClick={() => {
						setConfirmId(undefined);
						create();
					}}
				>
					<AddIcon aria-hidden="true" />
				</button>
			</div>
			{confirming && (
				<fieldset className={styles.confirm} aria-label={t("confirmDeletion")}>
					<span>{t("deletePrompt")}</span>
					<button ref={cancel} type="button" className={styles.textButton} onClick={dismissDelete}>
						{t("cancel")}
					</button>
					<button
						type="button"
						className={`${styles.textButton} ${styles.danger}`}
						aria-label={t("confirmDelete")}
						onClick={() => {
							setConfirmId(undefined);
							remove();
							composer.current?.focus();
						}}
					>
						{t("delete")}
					</button>
				</fieldset>
			)}
			<div
				className={styles.thread}
				role="tabpanel"
				id={`${id}-thread`}
				aria-labelledby={`${id}-${threads.findIndex((item) => item.id === thread.id)}`}
			>
				<SourcePicker key={thread.id} {...props} />
				<section
					ref={log}
					className={styles.log}
					aria-label={t("threadReplies")}
					onScroll={(event) => {
						const element = event.currentTarget;
						atEnd.current = element.scrollHeight - element.clientHeight - element.scrollTop <= 48;
					}}
				>
					{thread.turns.length === 0 && run.kind === "ready" ? (
						<div className={styles.empty}>
							<div className={styles.mark}>
								<Branch size={42} />
							</div>
							<h3>{t("emptyTitle")}</h3>
							<p>{t("emptyHint")}</p>
						</div>
					) : (
						<div className={styles.exchanges} key={thread.id}>
							{thread.turns.length > HISTORY_LIMIT && (
								<p className={styles.note}>{t("historyLimit", HISTORY_LIMIT)}</p>
							)}
							{thread.turns.map(({ id: turnId, question, answer }, index) => (
								<div key={turnId} className={styles.exchange}>
									<div className={styles.question} dir="auto">
										{question}
									</div>
									<ReplyCard
										fork={() => props.fork(index)}
										text={answer}
										canInsert={canInsert}
										insert={insert}
									/>
								</div>
							))}
							{run.kind !== "ready" && (
								<div className={styles.exchange}>
									<div className={styles.question} dir="auto">
										{run.question}
									</div>
									{(busy || run.text) && (
										<ReplyCard text={run.text} writing={busy} canInsert={canInsert} insert={insert} />
									)}
									{run.kind === "error" && <output className={styles.runNote}>{t(run.status)}</output>}
								</div>
							)}
						</div>
					)}
				</section>
				<form
					className={styles.composer}
					onSubmit={(event) => {
						event.preventDefault();
						if (canAsk && !isComposing.current) ask();
					}}
				>
					<div className={styles.inputRow}>
						<textarea
							ref={composer}
							aria-label={t("questionLabel")}
							placeholder={t("questionPlaceholder")}
							rows={2}
							maxLength={QUESTION_LIMIT}
							value={thread.draft}
							onChange={(event) => edit(event.currentTarget.value)}
							onCompositionStart={() => {
								isComposing.current = true;
							}}
							onCompositionEnd={() => {
								isComposing.current = false;
							}}
							onBlur={() => {
								isComposing.current = false;
							}}
							onKeyDown={(event) => {
								if (event.key !== "Enter" || composing(event) || isComposing.current || event.shiftKey) return;
								event.preventDefault();
								event.stopPropagation();
								if (canAsk && !event.repeat) ask();
							}}
						/>
						{busy ? (
							<button
								type="button"
								className={styles.send}
								aria-label={t("stopReply")}
								title={t("stopReply")}
								onClick={() => {
									stop();
									composer.current?.focus();
								}}
							>
								<StopCircleIcon aria-hidden="true" />
							</button>
						) : (
							<button
								type="submit"
								className={styles.send}
								aria-label={t("ask")}
								title={t("askShortcut")}
								disabled={!canAsk}
							>
								<ArrowUpwardIcon aria-hidden="true" />
							</button>
						)}
					</div>
					<div className={styles.meta}>
						<span className={styles.ellipsis} title={model}>
							{model}
						</span>
						<span className={styles.ellipsis}>{t("temporary")}</span>
						<span className={styles.privacy} title={t("privacyHint")}>
							{t("noTools")}
						</span>
					</div>
				</form>
			</div>
		</section>
	);
}
