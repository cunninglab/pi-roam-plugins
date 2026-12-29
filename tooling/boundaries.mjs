import assert from "node:assert/strict";
import { globSync, readFileSync, realpathSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { satisfies, valid } from "semver";
import { API } from "typescript/sync";

function json(path) {
	return JSON.parse(readFileSync(path, "utf8"));
}

const sdk = "@earendil-works/pi-roam";
export function product(folder) {
	const dir = resolve("plugins", folder);
	const pkg = json(join(dir, "package.json"));
	const manifest = json(join(dir, "plugin.json"));
	assert.equal(pkg.name, `pi-roam-${folder}`);
	assert.equal(manifest.name, `cunninglab.${folder}`);
	assert.equal(manifest.version, pkg.version, `${folder}: manifest and npm versions disagree`);
	assert.ok(
		typeof pkg.version === "string" && valid(pkg.version) === pkg.version,
		`${folder}: use an exact semantic version`,
	);
	assert.ok(
		readFileSync(join(dir, "CHANGELOG.md"), "utf8").split(/\r?\n/).includes(`## [${pkg.version}]`),
		`${folder}: missing changelog entry`,
	);
	assert.equal(pkg.license, "MIT");
	assert.deepEqual(Object.keys(pkg.peerDependencies), [sdk]);
	for (const pin of [pkg.devDependencies[sdk], json("package.json").devDependencies[sdk]])
		assert.ok(satisfies(pin, pkg.peerDependencies[sdk]), `${folder}: ${sdk}@${pin} not supported`);
	assert.ok(
		manifest.requires?.every((name) => name.startsWith("pi.")) ?? true,
		`${folder}: plugins must not require siblings`,
	);
	for (const group of ["dependencies", "optionalDependencies", "bundledDependencies", "bundleDependencies"]) {
		assert.equal(
			Object.keys(pkg[group] ?? {}).length,
			0,
			`${folder}: runtime dependencies need a standalone distribution plan`,
		);
	}
	for (const [name, version] of Object.entries(pkg.devDependencies)) {
		assert.ok(
			!name.startsWith("pi-roam-") && valid(version),
			`${folder}: pin ${name} to an external registry version`,
		);
	}
	return { dir, pkg, folder };
}

export function checkImports({ dir, pkg }) {
	const graph = new Map();
	const api = new API();
	try {
		for (const path of globSync("**/*.{ts,tsx}", { cwd: dir, exclude: ["node_modules/**", "dist/**"] })) {
			const file = join(dir, path);
			assert.equal(realpathSync(file), file, `${path}: linked source`);
			const local = [];
			graph.set(path, local);
			const lease = api.createSourceFileFromFile(file);
			for (const { text } of lease.sourceFile.imports) {
				if (text.startsWith(".")) {
					const target = relative(dir, resolve(dirname(file), text));
					local.push(target);
					assert.ok(!target.startsWith(`..${sep}`) && target !== "..", `${path}: import outside plugin: ${text}`);
				} else {
					const testing =
						path.startsWith(`test${sep}`) &&
						Object.keys(pkg.devDependencies).some((name) => text === name || text.startsWith(`${name}/`));
					assert.ok(
						testing ||
							isBuiltin(text) ||
							/^(@earendil-works\/(pi-roam\/v1|elanor-[\w-]+)|react|react-dom)(\/|$)/.test(text),
						`${path}: undeclared or cross-plugin import: ${text}`,
					);
				}
			}
			lease.dispose();
		}
	} finally {
		api.close();
	}

	return graph;
}

export function releaseFiles({ pkg }, graph) {
	const files = new Set([
		"LICENSE",
		"CHANGELOG.md",
		"README.md",
		"plugin.json",
		"package.json",
		"tsconfig.json",
		"plugin.ts",
	]);
	for (const file of pkg.files ?? []) {
		if (/^docs\/[\w-]+\.md$/.test(file)) files.add(file);
	}
	for (const entry of Object.values(pkg.exports ?? {})) files.add(entry.replace(/^\.\//, ""));
	for (const file of graph.keys()) if (/^(server|worker|web)\.tsx?$/.test(file)) files.add(file);
	for (const path of files) {
		assert.ok(!path.startsWith(`test${sep}`), `runtime imports tests: ${path}`);
		for (const imported of graph.get(path) ?? []) files.add(imported);
	}
	return [...files].sort();
}
