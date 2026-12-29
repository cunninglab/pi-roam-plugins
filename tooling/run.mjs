import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { checkImports, product, releaseFiles } from "./boundaries.mjs";

const [command, slug, ...extra] = process.argv.slice(2);
const folders = readdirSync("plugins", { withFileTypes: true })
	.filter((f) => f.isDirectory())
	.map((f) => f.name)
	.sort();
assert.ok(
	folders.length && !extra.length && (slug === undefined || folders.includes(slug)),
	`Choose one of: ${folders.join(", ")}`,
);
const products = (slug ? [slug] : folders).map(product);
const run = (bin, args, env = process.env) => execFileSync(bin, args, { stdio: "inherit", env });

function pack(plugin, temp, graph) {
	const { folder, pkg, dir } = plugin;
	const [result] = JSON.parse(
		execFileSync("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", temp], {
			cwd: dir,
			encoding: "utf8",
		}),
	);
	const filename = `${pkg.name}-${pkg.version}.tgz`;
	assert.equal(result.filename, filename);
	const files = result.files.map((f) => f.path).sort();
	assert.deepEqual(
		files,
		releaseFiles(plugin, graph),
		`${folder}: npm files must match the plugin entry points, imports and release docs`,
	);
	for (const file of files) {
		const content = readFileSync(join(dir, file), "utf8");
		assert.ok(
			!content.includes(process.cwd()) &&
				!/(?:file:\/|\/home\/[^/]+\/|\/Users\/[^/]+\/|\/tmp\/|\/opt\/pi-roam\/)/.test(content),
			`local reference in ${file}`,
		);
	}
	const bytes = readFileSync(join(temp, filename));
	const sum = `${createHash("sha256").update(bytes).digest("hex")}  ${filename}\n`;
	const dest = join("dist", folder, pkg.version);
	const archive = join(dest, filename);
	const sums = join(dest, "SHA256SUMS");
	const unpacked = join(temp, folder);
	mkdirSync(unpacked);
	if (command === "verify") {
		assert.ok(
			readFileSync(archive).equals(bytes),
			`${archive} differs from a fresh pack. Run npm run build -- ${folder}`,
		);
		assert.equal(readFileSync(sums, "utf8"), sum, `${archive}: checksum mismatch`);
	}
	run("tar", ["-xzf", command === "verify" ? archive : join(temp, filename), "--strip-components=1", "-C", unpacked]);
	run(resolve("node_modules/.bin/pi-roam"), ["plugin", "check", unpacked]);
	if (command === "build") {
		mkdirSync(dest, { recursive: true });
		writeFileSync(archive, bytes);
		writeFileSync(sums, sum);
	}
	console.log(archive, sum.split(" ")[0]);
	return unpacked;
}

const temp = mkdtempSync(join(tmpdir(), "roam-pack-"));
try {
	const dirs = [];
	for (const plugin of products) {
		const workspace = ["-w", `plugins/${plugin.folder}`];
		const graph = checkImports(plugin);
		switch (command) {
			case "check":
			case "test":
				run("npm", ["run", command, ...workspace]);
				break;
			case "build":
				pack(plugin, temp, graph);
				break;
			case "verify": {
				const dir = pack(plugin, temp, graph);
				dirs.push(dir);
				run("npm", ["test", ...workspace], { ...process.env, ROAM_TEST_PLUGIN_DIR: dir });
				run(process.execPath, ["tooling/smoke.mjs", dir]);
				break;
			}
			default:
				throw new Error(`Unknown command: ${command}`);
		}
	}
	if (dirs.length > 1) run(process.execPath, ["tooling/smoke.mjs", ...dirs]);
} finally {
	rmSync(temp, { recursive: true, force: true });
}
