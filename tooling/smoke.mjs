import { execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join, relative, sep } from "node:path";
import { promisify } from "node:util";

const repo = realpathSync(join(import.meta.dirname, ".."));
const cli = join(repo, "node_modules", ".bin", "pi-roam");
const exec = promisify(execFile);

function outsideRepo(path) {
	const rel = relative(repo, path);
	return isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`);
}

async function smoke(inputs) {
	if (!inputs.length || inputs.some((path) => !isAbsolute(path))) {
		throw new Error("Usage: node tooling/smoke.mjs <absolute-unpacked-dir> [<absolute-unpacked-dir>...]");
	}
	const plugins = inputs.map((input) => {
		const path = realpathSync(input);
		if (!outsideRepo(path)) throw new Error(`${input}: use an unpacked directory outside the repository`);
		const { name } = JSON.parse(readFileSync(join(path, "plugin.json"), "utf8"));
		if (typeof name !== "string" || !name || name.startsWith("-")) throw new Error(`${input}: invalid plugin name`);
		return { name, path };
	});
	const expected = new Map(plugins.map(({ name }) => [name, "absent"]));
	if (expected.size !== plugins.length) throw new Error("Use distinct plugin names");

	const temp = realpathSync(tmpdir());
	if (!outsideRepo(temp)) throw new Error("Use a temporary directory outside the repository");
	const work = mkdtempSync(join(temp, "pi-roam-smoke-"));
	const home = join(work, "home");
	const dir = join(work, "pi");
	const env = {
		HOME: home,
		PATH: [dirname(process.execPath), "/usr/bin", "/bin"].join(delimiter),
		PI_ROAM_MODEL_CATALOG: "http://127.0.0.1:0",
	};
	let interrupted;
	let startAttempted = false;
	const interrupt = (signal) => {
		interrupted = signal;
	};
	process.on("SIGINT", interrupt);
	process.on("SIGTERM", interrupt);
	async function run(command, ...args) {
		if (interrupted && command !== "stop") throw new Error(`Interrupted by ${interrupted}`);
		try {
			const { stdout } = await exec(cli, ["--dir", dir, command, ...args], { cwd: work, env, timeout: 60_000 });
			return stdout;
		} catch (error) {
			// Pi's raw output can contain owner links, including on failure.
			const step = command === "plugin" ? `plugin ${args[0]}` : command;
			throw new Error(`${step} failed (${error.code ?? error.signal ?? "unknown error"})`);
		}
	}
	async function verify(step) {
		const { plugins: rows, v } = JSON.parse(await run("plugin", "list", "--json"));
		if (v !== 1 || !Array.isArray(rows)) throw new Error("Unexpected plugin list format");
		for (const [name, state] of expected) {
			const row = rows.find((row) => row.name === name);
			if (state === "absent" ? row : row?.state !== state) {
				throw new Error(`${step}: ${name} expected ${state}, got ${row ? `listed as ${row.state}` : "absent"}`);
			}
		}
	}
	async function change(plugin, verb, state, ...args) {
		await run("plugin", verb, ...args);
		expected.set(plugin.name, state);
		await verify(`${verb} ${plugin.name}`);
		console.log(verb, plugin.name, state);
	}

	const install = (plugin) => change(plugin, "install", "loaded", plugin.copy, "--yes");
	const remove = (plugin) => change(plugin, "remove", "absent", plugin.copy);
	try {
		mkdirSync(home);
		for (const [index, plugin] of plugins.entries()) {
			plugin.copy = join(work, `plugin-${index}`);
			cpSync(plugin.path, plugin.copy, { recursive: true });
		}
		startAttempted = true;
		await run("start", "--host", "127.0.0.1", "--port", "0");
		await verify("fresh Pi");
		for (const plugin of plugins) await install(plugin);
		for (const [index, plugin] of plugins.entries()) {
			await change(plugin, "off", "off", plugin.name);
			await change(plugin, "on", "loaded", plugin.name);
			await remove(plugin);
			if (index < plugins.length - 1) await install(plugin);
		}
		for (const plugin of plugins.slice(0, -1)) await remove(plugin);
	} finally {
		try {
			if (startAttempted) await run("stop");
		} finally {
			rmSync(work, { recursive: true, force: true });
			process.off("SIGINT", interrupt);
			process.off("SIGTERM", interrupt);
		}
	}
	if (interrupted) throw new Error(`Interrupted by ${interrupted}`);
	console.log(`Smoke passed: ${plugins.map(({ name }) => name).join(", ")}`);
}

smoke(process.argv.slice(2)).catch((error) => {
	console.error(error.message);
	process.exitCode = 1;
});
