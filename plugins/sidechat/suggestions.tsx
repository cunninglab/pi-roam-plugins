import type { JsonValue } from "@earendil-works/pi-roam/v1";
import type { MentionWhere } from "@earendil-works/pi-roam/v1/mentions";
import { useMessages, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { type Found, MentionTypes } from "@earendil-works/pi-roam/v1/web/mentions";
import { ComposerParts, type TextSourceProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentProps, useId, useLayoutEffect, useRef, useState } from "react";
import { inlineSkillAllowed, skillInsertion, skillName, templateAllowed } from "./command-syntax.ts";
import { QUESTION_LIMIT } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./view.module.css";

function trigger(value: string, caret: number) {
	const before = value.slice(0, caret);
	const token = /^[/$][^\s/]*$/u.exec(before)?.[0] ?? /(?:^|[\s\p{Ps}\p{Pi}"'])(@[^\s/]*)$/u.exec(before)?.[1];
	if (!token) return;
	return { at: caret - token.length, prefix: token.charAt(0), query: token.slice(1) };
}

type Props = Omit<ComponentProps<"textarea">, "value" | "ref"> & {
	ref: React.RefObject<HTMLTextAreaElement | null>;
	value: string;
	where: MentionWhere;
	composing: React.RefObject<boolean>;
	edit: (text: string) => void;
};

export function Question({ where, edit, value, composing, ...field }: Props) {
	const { t } = useMessages(messages);
	const types = useRegistry(MentionTypes);
	const parts = useRegistry(ComposerParts);
	const Skills = types?.get("pi.prompt.skill")?.value.page.source;
	const part = parts?.get("pi.prompt.templates")?.value;
	const Templates =
		part?.slot === "suggestions" && part.trigger.character === "/" && part.completes.kind === "text"
			? part.completes.source
			: undefined;
	const [skills, reportSkills] = useState<Found<JsonValue>>();
	const [templates, reportTemplates] = useState<Parameters<TextSourceProps["report"]>[0]>();
	const [caret, setCaret] = useState<number>();
	const [index, select] = useState(0);
	const dismissed = useRef<number>(undefined);
	const insertion = useRef<number>(undefined);
	const list = useId();
	const options = useRef<HTMLDivElement>(null);
	const match = caret === undefined ? undefined : trigger(value, caret);
	const query = match?.query;
	const slash = match?.prefix === "/";
	const prompts =
		slash && templates && templates.query === query
			? templates.items.filter((item) => templateAllowed(item.label))
			: [];
	const items = [
		...prompts,
		...(match && skills && skills.query === query
			? skills.items
					.filter((item) => skillName(item.label) && (match.prefix !== "@" || inlineSkillAllowed(item.label)))
					.map((item) => ({
						...item,
						insert: skillInsertion(match.prefix, item.label),
					}))
			: []),
	];
	const active = index < items.length ? index : 0;
	const open = items.length > 0;
	useLayoutEffect(() => {
		if (open) options.current?.children[active]?.scrollIntoView({ block: "nearest" });
	}, [active, open]);
	useLayoutEffect(() => {
		if (insertion.current === undefined || !field.ref.current) return;
		field.ref.current.setSelectionRange(insertion.current, insertion.current);
		insertion.current = undefined;
	});
	function track(box: HTMLTextAreaElement) {
		if (dismissed.current === box.selectionStart) return;
		dismissed.current = undefined;
		setCaret(box.selectionStart === box.selectionEnd ? box.selectionStart : undefined);
		select(0);
	}
	function pick(insert: string) {
		if (!match || caret === undefined) return;
		const tail = value.slice(caret).replace(/^[\p{L}\p{M}\p{N}._-]* ?/u, "");
		const next = value.slice(0, match.at) + insert + tail;
		if (next.length > QUESTION_LIMIT) return;
		insertion.current = match.at + insert.length;
		edit(next);
		setCaret(undefined);
	}
	const scope = { workspace: where.workspace };
	return (
		<>
			{query !== undefined && Skills && (
				<Skills query={query} where={where} scope={scope} base purpose="insert" report={reportSkills} />
			)}
			{query !== undefined && slash && Templates && (
				<Templates query={query} where={where} scope={scope} report={reportTemplates} />
			)}
			{open && (
				<div ref={options} id={list} className={styles.suggestions} role="listbox" aria-label={t("suggestions")}>
					{items.map((item, i) => (
						<button
							type="button"
							tabIndex={-1}
							key={item.insert}
							id={`${list}-${i}`}
							role="option"
							aria-selected={active === i}
							onMouseDown={(event) => event.preventDefault()}
							onClick={() => pick(item.insert)}
						>
							<strong>{item.insert.trim()}</strong>
							<span>{item.hint}</span>
						</button>
					))}
				</div>
			)}
			<textarea
				{...field}
				value={value}
				aria-autocomplete="list"
				aria-controls={open ? list : undefined}
				aria-activedescendant={open ? `${list}-${active}` : undefined}
				onChange={(event) => {
					dismissed.current = undefined;
					edit(event.currentTarget.value);
					track(event.currentTarget);
				}}
				onSelect={({ currentTarget }) => {
					if (currentTarget.selectionStart !== caret || currentTarget.selectionEnd !== caret) track(currentTarget);
				}}
				onBlur={(event) => {
					setCaret(undefined);
					field.onBlur?.(event);
				}}
				onKeyDown={(event) => {
					if (
						!open ||
						composing.current ||
						event.nativeEvent.isComposing ||
						event.keyCode === 229 ||
						event.shiftKey
					)
						return field.onKeyDown?.(event);
					switch (event.key) {
						case "Escape":
							dismissed.current = caret;
							setCaret(undefined);
							break;
						case "ArrowUp":
						case "ArrowDown":
							select((active + (event.key === "ArrowUp" ? -1 : 1) + items.length) % items.length);
							break;
						case "Tab":
						case "Enter": {
							const item = items[active];
							if (item) pick(item.insert);
							break;
						}
						default:
							return field.onKeyDown?.(event);
					}
					event.preventDefault();
					event.stopPropagation();
				}}
			/>
		</>
	);
}
