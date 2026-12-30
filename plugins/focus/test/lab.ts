import assert from "node:assert/strict";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import {
	builtInPlugin,
	ids,
	TEST_MODEL_PROVIDER,
	testHarness,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import {
	type AssistantMessage,
	fauxAssistantMessage as answer,
	fauxToolCall as call,
	type FauxResponseFactory,
	openAIResponsesApi,
	type ToolCall,
} from "@earendil-works/pi-roam/v1/worker";

export { ctx, answer, call };
export const root = process.env.ROAM_TEST_PLUGIN_DIR ?? resolve(import.meta.dirname, "..");
const builtins = ["tools", "context", "environments"].map((name) => builtInPlugin(name));
export const tools = (...calls: ToolCall[]) => answer(calls, { stopReason: "toolUse" });
export const script = (code: string) => tools(call("codemode", { code }));
export const bash = (command: string, timeout?: number) =>
	tools(call("bash", { command, ...(timeout === undefined ? {} : { timeout }) }));

export function capture(bodies: string[], next: AssistantMessage, grammar = false): FauxResponseFactory {
	return async (input, options, _state, model) => {
		let sent: string | undefined;
		const result = await openAIResponsesApi()
			.streamSimple(
				{
					...model,
					api: "openai-responses",
					compat: { supportsOpenAIGrammarTools: grammar, supportsAdditionalTools: grammar },
					baseUrl: "http://127.0.0.1:1/v1",
				},
				input,
				{
					apiKey: "synthetic",
					maxRetries: 0,
					onPayload: options?.onPayload,
					fetch: async (_url, init) => {
						if (typeof init?.body === "string") sent = init.body;
						return new Response(
							'data: {"type":"response.completed","response":{"id":"r","status":"completed"}}\n\ndata: [DONE]\n\n',
							{ headers: { "content-type": "text/event-stream" } },
						);
					},
				},
			)
			.result();
		assert.equal(result.stopReason, "stop", result.errorMessage);
		assert.ok(sent);
		for (const message of input.messages) {
			if (
				message.role === "toolResult" &&
				message.details &&
				typeof message.details === "object" &&
				"reason" in message.details
			)
				assert.notEqual(message.details.reason, "missing_result");
		}
		const pending = new Map<string, string>();
		for (const item of JSON.parse(sent).input) {
			if (item.type === "function_call" || item.type === "custom_tool_call") {
				assert.ok(item.call_id && !pending.has(item.call_id));
				pending.set(item.call_id, `${item.type}_output`);
			} else if (item.type === "function_call_output" || item.type === "custom_tool_call_output") {
				assert.equal(pending.get(item.call_id), item.type, "orphan, mismatched or repeated result");
				pending.delete(item.call_id);
			}
		}
		assert.equal(pending.size, 0, "missing tool result");
		bodies.push(sent);
		return next;
	};
}

export function names(body: string) {
	const request = JSON.parse(body);
	assert.ok(Array.isArray(request.input));
	return [...(request.tools ?? []), ...request.input.flatMap((item: { tools?: unknown[] }) => item.tools ?? [])]
		.map((tool) => tool.name)
		.sort();
}

export async function lab(
	t: TestContext,
	enabled: boolean | string = true,
	fixture?: "price" | "transient" | "subagents" | "gap" | "report" | "filter",
) {
	const folder = await mkdtemp(join(tmpdir(), "focus-"));
	const plugins = typeof enabled === "string" ? [enabled] : enabled ? [root] : [];
	if (fixture && fixture !== "subagents") {
		const dir = await mkdtemp(join(tmpdir(), `fixture-${fixture}-`));
		await copyFile(join(import.meta.dirname, `${fixture}.ts`), join(dir, "worker.ts"));
		await writeFile(
			join(dir, "plugin.json"),
			JSON.stringify({
				name: `lab.${fixture}`,
				title: "Test",
				description: "Experimental control",
				version: "0.1.0",
				requires: ["pi.harness"],
			}),
		);
		t.after(() => rm(dir, { recursive: true, force: true }));
		plugins.push(dir);
	}
	const server = await testServer({ plugins: [TEST_MODEL_PROVIDER, ...plugins] }, ctx);
	const things = await thingsStore(server.host, ctx);
	const local = (await things.placesIn(things.pi, ctx)).find((p) => p.kind === "pi.environments.this-device");
	assert.ok(local);
	const h = await testHarness(
		server,
		{
			plugins: [...builtins, ...plugins, ...(fixture === "subagents" ? [builtInPlugin("subagents")] : [])],
			settings: fixture === "subagents" ? "agent thing" : "fixture",
			location: { machine: ids.thing(local.thing, Machine), folder: ids.folder(folder) },
		},
		ctx,
	);
	t.after(async () => {
		try {
			await h.close(ctx);
		} finally {
			await server.close(ctx);
			await rm(folder, { recursive: true, force: true });
		}
		assert.deepEqual(h.errors, []);
	});
	const conversation = async () => (await h.harness(ctx)).durable.root(ctx);
	const bodies: string[] = [];
	const ask = async (question: string, ...responses: AssistantMessage[]) => {
		h.respond(responses.map((r) => capture(bodies, r)));
		const before = bodies.length;
		const result = await h.ask(question, ctx);
		assert.equal(result.status, "done", JSON.stringify(result));
		assert.equal(bodies.length - before, responses.length);
	};
	return {
		h,
		folder,
		bodies,
		ask,
		conversation,
		server,
		workspace: things.pi,
		places: await things.placesIn(things.pi, ctx),
	};
}

export async function until(check: () => boolean) {
	for (let i = 0; i < 300; i++) {
		if (check()) return;
		await delay(20);
	}
	assert.fail("condition did not settle");
}
