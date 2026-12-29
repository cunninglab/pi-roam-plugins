import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CallSplitIcon, plugin, useMe, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	type ComposerButtonProps,
	composerPart,
	type SessionPartProps,
	SessionParts,
	sidePart,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef, useSyncExternalStore } from "react";
import styles from "./button.module.css";
import { SOURCE_LIMIT } from "./contract.ts";
import { messages } from "./messages.ts";
import { type Binding, Notebook } from "./notebook.tsx";
import { sidechatPlugin } from "./plugin.ts";

const pane = plugin("cunninglab.sidechat").sidePart<undefined>("pane");
export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	self.contribute(SessionParts, [
		sidePart({
			token: pane,
			title: messages.message("title"),
			icon: CallSplitIcon,
			component: Dock,
			keepMounted: true,
			opens: "open",
		}),
	]);
	composerPart(self, { slot: "controls", part: sidechatPlugin.id("open"), component: Button });
});

const bindings = new Map<string, Binding>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}
function notify() {
	for (const listener of listeners) listener();
}
function useKey({ session, conversation }: SessionPartProps) {
	const side = useSessionSide();
	const me = useMe();
	return side && me?.kind === "person" ? JSON.stringify([me.person, side.area, session, conversation]) : undefined;
}
function Dock(props: SessionPartProps) {
	const key = useKey(props);
	const me = useMe();
	const binding = useSyncExternalStore(subscribe, () => (key ? bindings.get(key) : undefined));
	return key && me?.kind === "person" ? (
		<Notebook
			part={JSON.stringify([me.person, props.session, props.conversation])}
			key={key}
			{...props}
			binding={binding}
		/>
	) : null;
}
function Button({ where, insert, focus }: ComposerButtonProps) {
	const { session, conversation } = where;
	return session && conversation ? (
		<Launcher session={session} conversation={conversation} insert={insert} focus={focus} />
	) : null;
}
function selection(session: string, conversation: string) {
	const picked = window.getSelection();
	if (!picked || picked.isCollapsed || picked.rangeCount !== 1) return "";
	const node = picked.getRangeAt(0).commonAncestorContainer;
	const origin = (node instanceof Element ? node : node.parentElement)?.closest("[data-transcript]");
	if (
		!origin ||
		origin.closest("[data-coding-session]")?.getAttribute("data-coding-session") !== session ||
		origin.getAttribute("data-transcript") !== conversation
	)
		return "";
	return picked.toString().trim().slice(0, SOURCE_LIMIT);
}
function Launcher({ session, conversation, insert, focus }: SessionPartProps & Pick<Binding, "insert" | "focus">) {
	const { t } = useMessages(messages);
	const main = useMainConversation(session);
	const side = useSessionSide();
	const key = useKey({ session, conversation });
	const button = useRef<HTMLButtonElement>(null);
	const enabled = key !== undefined && main.kind === "ready" && main.main === conversation;
	useEffect(() => {
		if (!enabled) return;
		bindings.set(key, { insert, focus });
		notify();
		const shortcut = (event: KeyboardEvent) => {
			if (
				event.defaultPrevented ||
				event.isComposing ||
				event.repeat ||
				!event.altKey ||
				event.ctrlKey ||
				event.metaKey ||
				event.shiftKey ||
				event.code !== "Slash" ||
				!button.current?.getClientRects().length
			)
				return;
			const frame = button.current.closest("[data-coding-session]");
			if (event.target instanceof Node && frame && !frame.contains(event.target)) {
				if (event.target !== document.body || document.querySelectorAll("[data-btw]").length !== 1) return;
			}
			event.preventDefault();
			button.current.click();
		};
		document.addEventListener("keydown", shortcut);
		return () => {
			document.removeEventListener("keydown", shortcut);
			bindings.delete(key);
			notify();
		};
	}, [enabled, key, insert, focus]);
	if (!enabled || !side) return null;
	return (
		<button
			data-btw=""
			className={styles.open}
			ref={button}
			type="button"
			title={t("launcherTitle")}
			aria-keyshortcuts="Alt+/"
			aria-label={t("open")}
			onClick={() => {
				bindings.set(key, { insert, focus, request: { text: selection(session, conversation) } });
				notify();
				side.open(pane);
			}}
		>
			<CallSplitIcon />
			<span>btw</span>
		</button>
	);
}
