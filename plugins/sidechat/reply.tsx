import { Markdown } from "@earendil-works/elanor-markdown/react";
import { CallSplitIcon, SubdirectoryArrowRightIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { createRef, PureComponent, type RefObject, useEffect, useRef, useState } from "react";
import { messages } from "./messages.ts";
import type { PanelProps } from "./panel.ts";
import styles from "./view.module.css";

function modelAddress(_url: string, kind: "link" | "image", safeAddress: string | null) {
	return kind === "image" ? null : safeAddress;
}

function capture(root: HTMLElement) {
	const selection = root.ownerDocument.getSelection();
	if (
		!selection ||
		selection.isCollapsed ||
		!root.contains(selection.anchorNode) ||
		!root.contains(selection.focusNode)
	)
		return null;
	const range = selection.getRangeAt(0);
	const before = range.cloneRange();
	before.selectNodeContents(root);
	before.setEnd(range.startContainer, range.startOffset);
	return { offset: before.toString().length, text: range.toString(), backward: selection.direction === "backward" };
}

type Bookmark = ReturnType<typeof capture>;
type BodyProps = { id: string; text: string; writing: boolean };

// Completing a Markdown paragraph can replace its text node to keep the last two words together.
class Body extends PureComponent<BodyProps, never, Bookmark> {
	private root = createRef<HTMLDivElement>();
	getSnapshotBeforeUpdate() {
		return this.root.current ? capture(this.root.current) : null;
	}
	componentDidUpdate(_props: BodyProps, _state: never, bookmark: Bookmark) {
		const root = this.root.current;
		if (!root || !bookmark?.text) return;
		const selection = root.ownerDocument.getSelection();
		if (!selection || (selection.rangeCount && selection.getRangeAt(0).toString() === bookmark.text)) return;
		const { text, backward } = bookmark;
		let offset = bookmark.offset;
		const content = root.textContent;
		if (!content.startsWith(text, offset)) {
			offset = content.indexOf(text);
			if (offset === -1 || content.lastIndexOf(text) !== offset) return;
		}
		const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
		let start: Node | undefined;
		let from = 0,
			at = 0;
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			const next = at + (node.nodeValue?.length ?? 0);
			if (!start && next > offset) {
				start = node;
				from = offset - at;
			}
			if (start && next >= offset + text.length) {
				const to = offset + text.length - at;
				if (backward) selection.setBaseAndExtent(node, to, start, from);
				else selection.setBaseAndExtent(start, from, node, to);
				return;
			}
			at = next;
		}
	}
	render() {
		const { id, text, writing } = this.props;
		return (
			<div ref={this.root} className={styles.markdown} data-sidechat-body={id}>
				<Markdown text={text} writing={writing} urlTransform={modelAddress} />
			</div>
		);
	}
}

export function useReplySelection(log: RefObject<HTMLElement | null>) {
	const [selected, setSelected] = useState<{ id: string; text: string }>();
	useEffect(() => {
		const root = log.current;
		if (!root) return;
		const doc = root.ownerDocument;
		function update() {
			const selection = doc.getSelection();
			const anchor = selection?.anchorNode;
			const body = (anchor instanceof Element ? anchor : anchor?.parentElement)?.closest<HTMLElement>(
				"[data-sidechat-body]",
			);
			const id = body?.dataset.sidechatBody;
			if (
				!id ||
				!selection ||
				selection.isCollapsed ||
				!root?.contains(body) ||
				!body?.contains(selection.focusNode)
			)
				setSelected(undefined);
			else setSelected({ id, text: selection.toString().trim() });
		}
		doc.addEventListener("selectionchange", update);
		return () => doc.removeEventListener("selectionchange", update);
	}, [log]);
	return selected;
}
export function ReplyCard({
	id,
	selected,
	text,
	writing = false,
	fork,
	canInsert,
	insert,
}: Pick<PanelProps, "canInsert" | "insert"> & {
	id: string;
	selected: string;
	text: string;
	writing?: boolean;
	fork?: () => void;
}) {
	const { t } = useMessages(messages);
	const content = useRef<HTMLDivElement>(null);
	const [feedback, setFeedback] = useState<"" | "copied" | "copyFailed" | "addedToDraft">("");
	const feedbackTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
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
		<div ref={content} className={styles.reply}>
			{text ? (
				<Body id={id} text={text} writing={writing} />
			) : (
				<output className={styles.thinking}>{t("thinking")}</output>
			)}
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
						<SubdirectoryArrowRightIcon aria-hidden="true" />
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
							<CallSplitIcon aria-hidden="true" />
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
