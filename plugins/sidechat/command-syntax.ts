export const mainOnly = new Set([
	"compact",
	"settings",
	"model",
	"tree",
	"thinking",
	"scoped-models",
	"export",
	"import",
	"share",
	"bug",
	"copy",
	"name",
	"session",
	"changelog",
	"hotkeys",
	"fork",
	"clone",
	"trust",
	"login",
	"logout",
	"new",
	"resume",
	"reload",
	"quit",
	"debug",
]);

export function skillName(name: string) {
	return name.length > 0 && name.length <= 200 && !/[\s/]/u.test(name);
}

function dollarSkill(name: string) {
	return !/^\d+(?:[.,]\d+)?%?$/u.test(name) && !/^[A-Z][A-Z0-9_]*$/u.test(name);
}

export function skillInsertion(prefix: string, name: string) {
	const explicit = prefix === "/" || (prefix === "$" && !dollarSkill(name));
	return `${explicit ? "/skill:" : prefix}${name} `;
}

export function leadingSkill(input: string) {
	const token = /^(?:\/skill:|\$)([^\s/]+)(?=\s|$)/u.exec(input);
	const name = token?.[1];
	if (!token || !name || !skillName(name) || (input.startsWith("$") && !dollarSkill(name))) return;
	return { name, end: token[0].length };
}

export function templateAllowed(name: string) {
	return !mainOnly.has(name) && !name.startsWith("skill:");
}

export function inlineSkillAllowed(name: string) {
	const found = Array.from(inlineSkills(`@${name}`));
	return found.length === 1 && found[0]?.name === name && found[0].at === 0 && found[0].end === name.length + 1;
}

export function* inlineSkills(text: string) {
	for (const match of text.matchAll(
		/(?:^|[\s\p{Ps}\p{Pi}"'])@([^\s,;:!?，。；：！？、…—\p{Ps}\p{Pi}\p{Pe}\p{Pf}"']+)/gu,
	)) {
		const token = match[1];
		if (!token) continue;
		const name = token.replace(/\.+$/u, "");
		if (!skillName(name)) continue;
		const at = match.index + match[0].length - token.length - 1;
		yield { name, at, end: at + name.length + 1 };
	}
}
