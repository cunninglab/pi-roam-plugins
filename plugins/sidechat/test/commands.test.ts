import assert from "node:assert/strict";
import test from "node:test";
import { inlineSkillAllowed, inlineSkills, leadingSkill, skillInsertion, templateAllowed } from "../command-syntax.ts";

test("skill completions round-trip through the worker's leading syntax", () => {
	for (const name of ["Review", "review_v2", "3d", "d", "审查", "a".repeat(200)]) {
		assert.equal(skillInsertion("$", name), `$${name} `);
		assert.equal(leadingSkill(`$${name} question`)?.name, name);
	}
	for (const name of ["00", "100", "1.50", "23,5%", "HOME", "PATH_1"]) {
		assert.equal(leadingSkill(`$${name}`), undefined);
		assert.equal(skillInsertion("$", name), `/skill:${name} `);
		assert.equal(leadingSkill(`/skill:${name} `)?.name, name);
	}
	for (const name of ["compact", "model", "review", "审查", "test+v2!"]) {
		assert.equal(skillInsertion("/", name), `/skill:${name} `);
		assert.equal(leadingSkill(`/skill:${name} `)?.name, name);
	}
	for (const plain of ["", "$", "00", "/home/agent", "$review/path", "/skill:", "/skill:a/b", `$${"a".repeat(201)}`])
		assert.equal(leadingSkill(plain), undefined);
});

test("inline skill boundaries keep punctuation and never expand a word or path prefix", () => {
	for (const text of ["@review.", "Check (@review)", "“@review”", "请看【@review】，谢谢", "@review！"]) {
		const [mention] = inlineSkills(text);
		assert.equal(mention?.name, "review");
		assert.equal(text.slice(mention.at, mention.end), "@review");
	}
	for (const text of ["@review工具", "@review/path", "@review2", "user@review", "路@review", "@review_more"])
		assert.equal(
			Array.from(inlineSkills(text)).some(({ name }) => name === "review"),
			false,
		);
	assert.deepEqual(
		Array.from(inlineSkills("@审查。 @review_v2 @3d"), ({ name }) => name),
		["审查", "review_v2", "3d"],
	);
});

test("autocomplete excludes punctuation-broken inline skills and reserved template prefixes", () => {
	for (const name of ["review", "review_v2", "3d", "审查"]) assert.equal(inlineSkillAllowed(name), true);
	for (const name of ["review:v2", "review!", "review.", "a,b", "a/b"]) assert.equal(inlineSkillAllowed(name), false);
	for (const name of ["review:v2", "review!"]) {
		assert.equal(skillInsertion("/", name), `/skill:${name} `);
		assert.equal(leadingSkill(`/skill:${name} question`)?.name, name);
	}
	assert.equal(templateAllowed("compare"), true);
	assert.equal(templateAllowed("compact"), false);
	assert.equal(templateAllowed("model"), false);
	assert.equal(templateAllowed("skill:review"), false);
});
