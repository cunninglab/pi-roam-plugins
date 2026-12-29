import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkImports, releaseFiles } from "./boundaries.mjs";

function sample(t, source) {
	const dir = mkdtempSync(join(realpathSync(tmpdir()), "plugin-imports-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	writeFileSync(join(dir, "server.ts"), source);
	return { dir, pkg: { devDependencies: {} } };
}

test("the release follows transitive facet imports, not every file copied into the folder", (t) => {
	const p = sample(t, `export * from './first.ts';`);
	writeFileSync(join(p.dir, "first.ts"), `import './second.ts';`);
	writeFileSync(join(p.dir, "second.ts"), "");
	writeFileSync(join(p.dir, "unrelated.ts"), "");
	const files = releaseFiles(p, checkImports(p));
	assert.ok(files.includes("second.ts"));
	assert.ok(!files.includes("unrelated.ts"));
});

test("even type-only relative imports cannot reach a sibling", (t) => {
	const p = sample(t, `import type { Detail } from '../other/private.ts';`);
	assert.throws(() => checkImports(p), /import outside plugin/);
});

test("npm workspace links cannot supply runtime imports", (t) => {
	const p = sample(t, `await import('pi-roam-other/contract');`);
	assert.throws(() => checkImports(p), /cross-plugin import/);
});

test("a product can ship a named Roam document without shipping its entire docs folder", () => {
	const expected = releaseFiles({ pkg: { files: ["docs/usage.md", "*.ts"] } }, new Map());
	assert.ok(expected.includes("docs/usage.md"));
	assert.ok(!expected.includes("*.ts"));
});
