import {
	type Context,
	type Ctx,
	epochNow,
	epochPlus,
	obj,
	type PiRoamPrincipal,
	str,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey, PlacedMention } from "@earendil-works/pi-roam/v1/harness";
import { defineMentionType, MENTIONS_MAX } from "@earendil-works/pi-roam/v1/mentions";
import { Expansion } from "@earendil-works/pi-roam/v1/worker/mentions";
import { inlineSkills, leadingSkill, mainOnly, skillName } from "./command-syntax.ts";

const skill = defineMentionType("pi.prompt.skill", obj({ name: str({ min: 1, max: 200 }) }));
const limit = 64_000;
const marker = "[... truncated ...]";
type Prompt = { prompt: string } | { error: string };

function truncate(text: string, budget: number) {
	if (text.length <= budget) return text;
	if (budget < marker.length) return "";
	return text.slice(0, budget - marker.length).replace(/[\uD800-\uDBFF]$/u, "") + marker;
}

function mentionsIn(text: string, leading?: string) {
	const mentions: PlacedMention[] = [];
	function add(name: string, at: number, end: number) {
		mentions.push({ type: skill.name, label: name, subject: { name }, at, end });
	}
	if (leading) add(leading, 0, leading.length + 1);
	for (const { name, at, end } of inlineSkills(text)) {
		if (leading && at <= leading.length) continue;
		add(name, at, end);
		if (mentions.length === MENTIONS_MAX) break;
	}
	return mentions;
}

export async function expandQuestion(
	question: string,
	conversation: ConversationKey,
	ctx: Ctx<PiRoamPrincipal>,
	context: Context,
): Promise<Prompt> {
	const input = question.trimStart();
	const slash = /^\/([^\s/]+)(?=\s|$)/u.exec(input)?.[1];
	if (slash && mainOnly.has(slash))
		return { error: `Run /${slash} in the main conversation. Sidechat expands skills and prompt templates.` };
	const explicit = leadingSkill(input);
	const unavailable = (): Prompt =>
		explicit
			? { error: `Skill "${explicit.name}" is unavailable here. Check Skills settings or reload in main.` }
			: { prompt: question };
	if (!slash && !explicit && !question.includes("@")) return { prompt: question };
	const expansion = await ctx.get(Expansion, {}).catch(() => undefined);
	if (!expansion) return unavailable();
	const deadline = epochPlus(epochNow(), 10_000);
	const expand = (text: string, mentions: PlacedMention[]) =>
		expansion.expand({ conversation, text, mentions, deadline }, context).catch(() => undefined);
	const failure = { error: "Could not expand skills or prompt templates." };
	let text = question;
	let name = explicit?.name;
	if (slash && !explicit) {
		const rewritten = await expand(input, []);
		if (!rewritten) return failure;
		if (rewritten.text !== input) {
			text = rewritten.text;
			if (!text.trim()) return { error: "The expanded template is empty." };
			// The native rewrite returns flat text, not argument spans. Keep the original arguments on overflow.
			if (text.length > limit) {
				const args = input.slice(slash.length + 1);
				text = truncate(text, limit - args.length) + args;
			}
		} else if (skillName(slash)) name = slash;
	}
	// Normalize a leading skill to a native mention. Never rewrite a template's output a second time.
	const prefixLength = explicit?.end ?? (name?.length ?? 0) + 1;
	const padding = !name && text.startsWith("/") ? " " : "";
	const said = name ? `@${name}${input.slice(prefixLength)}` : padding + text;
	const mentions = mentionsIn(said, name);
	if (!mentions.length) return { prompt: text };
	const result = await expand(said, mentions);
	if (!result) return failure;
	const parts: (string | { block: string })[] = [];
	let from = padding.length;
	for (const { mention, content } of result.mentions) {
		const leading = name && mention.at === 0;
		const expanded = mention.outcome === "expanded" || mention.outcome === "cut";
		if (leading && explicit && !expanded) return unavailable();
		if (!expanded && !leading) continue;
		parts.push(said.slice(from, mention.at));
		parts.push(
			expanded
				? { block: content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n") }
				: question.slice(0, question.length - input.length + prefixLength),
		);
		from = mention.end;
	}
	parts.push(said.slice(from));
	let budget = limit;
	for (const part of parts) if (typeof part === "string") budget -= part.length;
	let prompt = "";
	for (const part of parts) {
		if (typeof part === "string") prompt += part;
		else {
			const block = truncate(part.block, budget);
			prompt += block;
			budget -= block.length;
		}
	}
	return { prompt };
}
