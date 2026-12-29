import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

function create(slug) {
	const root = resolve(import.meta.dirname, "..");
	if (process.cwd() !== root) throw new Error("Run from the repository root.");
	const workspace = `plugins/${slug}`;
	const target = join(root, workspace);
	if (fs.lstatSync(target, { throwIfNoEntry: false })) throw new Error(`${workspace} already exists.`);
	const bin = join(root, "node_modules", ".bin");
	const pi = join(bin, "pi-roam");
	const biome = join(bin, "biome");
	if (!fs.existsSync(pi) || !fs.existsSync(biome))
		throw new Error("Run npm install --ignore-scripts from the repository root first.");

	const sandbox = fs.mkdtempSync(join(tmpdir(), "pi-roam-new-"));
	let staging;
	try {
		const home = join(sandbox, "home");
		const data = join(sandbox, "pi");
		fs.mkdirSync(home, { mode: 0o700 });
		fs.mkdirSync(data, { mode: 0o700 });
		const env = { HOME: home, PATH: dirname(process.execPath), TMPDIR: sandbox, NODE_DISABLE_COMPILE_CACHE: "1" };
		staging = fs.mkdtempSync(join(root, ".create-plugin-"));
		const seed = join(staging, slug);
		const description = "A starter plugin with a counter and its view.";
		const args = ["plugin", "new", seed, "--dir", data, "--name", `cunninglab.${slug}`, "--description", description];
		execFileSync(pi, args, { cwd: sandbox, env });

		const pkgPath = join(seed, "package.json");
		const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
		pkg.name = `pi-roam-${slug}`;
		pkg.scripts["test:server"] = pkg.scripts.test;
		pkg.scripts.test = "npm run test:server && npm run test:page";
		pkg.files = ["*.ts", "*.tsx", "*.module.css", "plugin.json", "tsconfig.json", "CHANGELOG.md", "LICENSE"];
		fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, "\t")}\n`);
		fs.copyFileSync(join(root, "LICENSE"), join(seed, "LICENSE"));

		const readme = join(seed, "README.md");
		const archive = `${pkg.name}-${pkg.version}.tgz`;
		const install = `## Install a release archive

Requires Pi Roam ${pkg.devDependencies["@earendil-works/pi-roam"]}. Get a trusted copy of \`${archive}\`. Run these commands on the Pi Roam host from the folder containing the archive.
Keep the unpacked directory in place after installing.

\`\`\`sh
dir="$HOME/pi-roam-addons/${slug}-${pkg.version}"
mkdir -p "$HOME/pi-roam-addons"
mkdir "$dir" &&
  tar -xzf ${archive} --strip-components=1 -C "$dir" &&
  pi-roam plugin check "$dir" &&
  pi-roam plugin install "$dir"
\`\`\`
`;
		fs.writeFileSync(
			readme,
			fs
				.readFileSync(readme, "utf8")
				.replace("npm test\nnpm run test:page", "npm test")
				.replace("## Develop", `${install}\n## Develop`),
		);
		execFileSync(biome, ["check", "--write", "."], { cwd: seed, env });

		fs.renameSync(seed, target);
	} finally {
		if (staging) fs.rmSync(staging, { recursive: true, force: true });
		fs.rmSync(sandbox, { recursive: true, force: true });
	}
	console.log(`Created ${workspace}.`);
	console.log("Run npm install --ignore-scripts from the repository root to update the workspace lockfile.");
}

try {
	const [slug] = process.argv.slice(2);
	if (process.argv.length !== 3 || slug.length > 117 || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(slug)) {
		throw new Error(
			"Usage: node tooling/create-plugin.mjs <slug> (lowercase kebab-case, starts with a letter, max 117 characters)",
		);
	}
	create(slug);
} catch (error) {
	console.error(error.message);
	process.exitCode = 1;
}
