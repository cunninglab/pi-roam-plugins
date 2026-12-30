import { posix, win32 } from "node:path";
import { BACKGROUND_CONTEXT, type Context, withTicks } from "@earendil-works/pi-roam/v1";
import { CodingToolsKind } from "@earendil-works/pi-roam/v1/tools";
import {
	createCodingTools,
	type ExecutionEnv,
	type Extension,
	type ImageProcessor,
	type Tool,
	type ToolCall,
	type ToolExecutionApi,
	type ToolResultMessage,
} from "@earendil-works/pi-roam/v1/worker";
import type { HeldThing } from "@earendil-works/pi-roam/v1/worker/harness";

type Coding = HeldThing<typeof CodingToolsKind>;
function isCoding(held: HeldThing | Coding): held is Coding {
	return held.kind === CodingToolsKind.name;
}

export function readGrant(held: HeldThing | undefined) {
	if (!held || !isCoding(held) || !held.granted.has("use") || held.ref.state.value.kind !== "live") return;
	const use = withTicks(held.ref, "use");
	if (!use || use.disabled.value.includes("read")) return;
	return { thing: held.thing, ref: held.ref, maxLines: use.maxLines.value, maxBytes: use.maxBytes.value };
}
export type Grant = ReturnType<typeof readGrant>;
export function sameGrant(initial: Grant, current: Grant) {
	return (
		initial?.thing === current?.thing &&
		initial?.ref === current?.ref &&
		initial?.maxLines === current?.maxLines &&
		initial?.maxBytes === current?.maxBytes
	);
}

type Output = ToolResultMessage["content"];
type Inspection = {
	definition: Tool;
	execute(call: ToolCall, env: ExecutionEnv, context: Context): Promise<Output>;
};
export type ReadRuntime = Pick<ToolExecutionApi, "models" | "agent" | "conversationId" | "taskId" | "registry">;

// Native read needs the environment and the agent's image limits, not task or transcript capabilities.
function readApi(runtime: ReadRuntime, env: ExecutionEnv, callId: string): ToolExecutionApi {
	function unavailable(): never {
		throw new Error("Unavailable in read-only sidechat");
	}
	return {
		env,
		callId,
		caller: "model",
		agent: (ctx) => runtime.agent(ctx),
		models: runtime.models,
		taskId: runtime.taskId,
		conversationId: runtime.conversationId,
		registry: runtime.registry,
		wake: undefined,
		checkpoint: undefined,
		outputWindow: undefined,
		now: Date.now,
		output: unavailable,
		retainedOutput: unavailable,
		diagnostic: unavailable,
		details: unavailable,
		commit: unavailable,
		memo: unavailable,
		readSignal: unavailable,
		createTask: unavailable,
		getTask: unavailable,
		waitForTask: unavailable,
		conversation: unavailable,
		executeTool: unavailable,
		watchDoc: unavailable,
		snapshot: unavailable,
		snapshotAsOf: unavailable,
	};
}

const exclude = [".git", "node_modules"];
async function workspacePath(env: ExecutionEnv, path: unknown, context: Context) {
	if (
		typeof path !== "string" ||
		win32.isAbsolute(path) ||
		path.includes(":") ||
		path.split(/[\\/]/).some((p) => p === ".." || exclude.includes(p))
	)
		throw new Error("Expected a relative workspace path");
	const paths = win32.isAbsolute(env.cwd) && !posix.isAbsolute(env.cwd) ? win32 : posix;
	const root = await env.canonicalPath(env.cwd, context);
	const target = await env.canonicalPath(paths.join(env.cwd, path), context);
	if (!root.ok || !target.ok) throw new Error("Cannot resolve workspace path");
	const relative = paths.relative(root.value, target.value);
	if (paths.isAbsolute(relative) || relative.split(paths.sep).some((p) => p === ".." || exclude.includes(p)))
		throw new Error("Outside workspace");
	return { paths, relative, absolute: target.value };
}

const FILE_BYTES = 131072;
const OUTPUT_BYTES = 8192;

async function readPrefix(env: ExecutionEnv, path: string, context: Context) {
	const reader = await env.openBinaryReader(path, { noFollow: true }, context);
	if (!reader.ok) throw new Error("Cannot open file");
	try {
		// One byte of lookahead distinguishes an exact fit from a partial search.
		const bytes = await reader.value.read(0, FILE_BYTES + 1, context);
		if (!bytes.ok) throw new Error("Cannot read file");
		return bytes.value;
	} finally {
		await reader.value.close(BACKGROUND_CONTEXT);
	}
}

async function search(env: ExecutionEnv, path: unknown, query: string | undefined, context: Context) {
	const { paths, absolute, relative } = await workspacePath(env, path, context);
	const info = await env.fileInfo(absolute, context);
	if (!info.ok) throw new Error("Cannot inspect path");
	const files: string[] = [];
	const notices = new Set<string>();
	const single = info.value.kind === "file";
	if (single && query !== undefined) files.push(relative);
	else {
		const listing = await env.listFiles?.(absolute, { maxEntries: 64, maxBytes: 8192, exclude }, context);
		if (!listing?.ok) throw new Error("Cannot list directory");
		if (listing.value.truncated) notices.add("[Truncated: listing limit]");
		for (const entry of listing.value.entries) {
			if (entry.kind === "file") files.push(paths.join(relative, entry.path));
		}
		files.sort();
	}
	if (query === undefined) return [...files, ...notices].join("\n");
	const matches: string[] = [];
	const encoder = new TextEncoder();
	let remaining = new Uint8Array(OUTPUT_BYTES);
	let unreadable = 0;
	let binary = 0;
	searchFiles: for (const file of files) {
		context.abortSignal?.throwIfAborted();
		let bytes: Uint8Array;
		try {
			bytes = await readPrefix(env, paths.join(env.cwd, file), context);
		} catch (error) {
			context.abortSignal?.throwIfAborted();
			if (single) throw error;
			unreadable++;
			continue;
		}
		context.abortSignal?.throwIfAborted();
		const prefix = bytes.subarray(0, FILE_BYTES);
		if (prefix.includes(0)) {
			binary++;
			continue;
		}
		if (bytes.length > FILE_BYTES) notices.add("[Truncated: per-file byte limit]");
		for (const [index, line] of new TextDecoder().decode(prefix).split(/\r?\n/).entries()) {
			if (!line.includes(query)) continue;
			const match = `${file}:${index + 1}:${line}`;
			if (matches.length) remaining = remaining.subarray(1); // newline
			const { read, written } = encoder.encodeInto(match, remaining);
			matches.push(match.slice(0, read));
			remaining = remaining.subarray(written);
			if (read < match.length || !remaining.length) {
				notices.add("[Truncated: output byte limit]");
				break searchFiles;
			}
			if (matches.length === 50) {
				notices.add("[Truncated: match limit]");
				break searchFiles;
			}
		}
	}
	if (unreadable) notices.add(`[Note: skipped ${unreadable} unreadable file(s)]`);
	if (binary) notices.add(`[Note: skipped ${binary} binary file(s)]`);
	return [...matches, ...notices].join("\n");
}

export async function runInspection(
	tool: Inspection | undefined,
	call: ToolCall,
	env: ExecutionEnv | undefined,
	context: Context,
): Promise<ToolResultMessage> {
	const result = { role: "toolResult", toolCallId: call.id, toolName: call.name, timestamp: Date.now() } as const;
	if (tool && env) {
		context.abortSignal?.throwIfAborted();
		try {
			const content = await tool.execute(call, env, context);
			return { ...result, content, isError: false };
		} catch {
			context.abortSignal?.throwIfAborted();
		}
	}
	const text = tool
		? "Workspace inspection failed. Check the relative path and arguments."
		: "Tool refused: read-only sidechat.";
	return { ...result, content: [{ type: "text", text }], isError: true };
}

export function inspections(grant: Grant, images: ImageProcessor, runtime: ReadRuntime) {
	const offered = new Map<string, Inspection>();
	if (!grant) return offered;
	const native: Extension = createCodingTools({ images, maxLines: grant.maxLines, maxBytes: grant.maxBytes });
	const read = native.tools?.find((tool) => tool.name === "read");
	if (!read) return offered;
	const properties = "properties" in read.parameters ? read.parameters.properties : undefined;
	const parameters =
		properties && typeof properties === "object"
			? {
					...read.parameters,
					properties: { ...properties, path: { type: "string", description: "Workspace-relative path" } },
				}
			: read.parameters;
	offered.set("read", {
		definition: {
			name: read.name,
			description: `${read.description} Use only workspace-relative paths.`,
			parameters,
		},
		async execute(call, env, context) {
			const { path, offset = 1, limit } = call.arguments;
			if (
				typeof offset !== "number" ||
				!Number.isSafeInteger(offset) ||
				offset < 1 ||
				(limit !== undefined && (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 1))
			)
				throw new Error("Invalid pagination");
			const { absolute } = await workspacePath(env, path, context);
			const result = await read.execute(
				{ ...call.arguments, path: absolute },
				readApi(runtime, env, call.id),
				context,
			);
			if (result.kind || result.isError) throw new Error("Cannot read file");
			let line = offset;
			// The SDK separates continuation/truncation diagnostics from the actual file contents.
			const notices = result.diagnostics?.map((d) => `[${d.message}]`).join("\n");
			// Native read omits the text block when the selected line is empty.
			const blocks: Output = result.output?.length ? result.output : [{ type: "text", text: "" }];
			return blocks.map((block): Output[number] => {
				if (block.type !== "text") return block;
				const text = block.text
					.split("\n")
					.map((value) => `${line++}: ${value}`)
					.join("\n");
				return { type: "text", text: notices ? `${text}\n\n${notices}` : text };
			});
		},
	});
	for (const name of ["list_files", "grep_text"]) {
		const grep = name === "grep_text";
		offered.set(name, {
			definition: {
				name,
				description: grep
					? "Find literal text in a workspace file or directory (bounded)."
					: "Recursively list workspace files (bounded).",
				parameters: {
					type: "object",
					properties: {
						path: { type: "string", description: "Relative workspace path" },
						...(grep ? { query: { type: "string", minLength: 1 } } : {}),
					},
					required: grep ? ["query"] : [],
				},
			},
			async execute(call, env, context) {
				const { path = ".", query } = call.arguments;
				if (!grep) return [{ type: "text", text: await search(env, path, undefined, context) }];
				if (typeof query !== "string" || !query) throw new Error("Expected nonempty query");
				return [{ type: "text", text: await search(env, path, query, context) }];
			},
		});
	}
	return offered;
}
