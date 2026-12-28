import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";

export async function installed(t: TestContext) {
	const dir = await mkdtemp(join(tmpdir(), "sidechat-pack-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const name = execFileSync("npm", ["pack", "--ignore-scripts", "--silent", "--pack-destination", dir], {
		encoding: "utf8",
	}).trim();
	execFileSync("tar", ["-xzf", join(dir, name), "-C", dir]);
	return join(dir, "package");
}
