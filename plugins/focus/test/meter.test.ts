import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import {
	calculateCost,
	contentText,
	createModels,
	createRegistry,
	defineExtension,
	fauxAssistantMessage,
	fauxProvider,
	GenerationTask,
	Harness,
	hook,
	MemoryStorage,
	recordUsage,
	type Usage,
	UsageDoc,
} from "@earendil-works/pi-roam/v1/worker";
import { metered } from "../meter.ts";

for (const priced of [true, false]) {
	test(`next request shows cached usage and ${priced ? "catalog spend" : "unknown spend"} from the ledger`, async (t) => {
		const cost = priced ? { input: 2, output: 10, cacheRead: 1, cacheWrite: 4 } : undefined;
		const faux = fauxProvider({ models: [{ id: "chat", contextWindow: 64000, cost }] });
		const models = createModels();
		models.setProvider(faux.provider);
		const registry = createRegistry();
		let missing = false;
		const meter = hook(GenerationTask, {
			beforeRequest: metered,
			// Faux simulates cache usage but does not price it. Apply the SDK catalog rates before commit.
			afterResponse({ usage }) {
				if (missing) usage.input = usage.output = usage.cacheRead = usage.cacheWrite = usage.totalTokens = 0;
				if (priced) calculateCost(faux.getModel(), usage);
			},
		});
		registry.install(defineExtension({ name: "meter", hooks: [meter] }));
		const h = await Harness.open(new MemoryStorage(), { models, registry }, ctx);
		t.after(() => h.close(ctx));
		const model = { provider: faux.provider.id, modelId: "chat" };
		const c = await h.root(ctx, { agent: { model } });

		async function ask(content: string, expected: string) {
			let request = "";
			faux.setResponses([
				({ messages }) => {
					const last = messages.at(-1);
					if (last?.role === "user") request = contentText(last.content, "");
					return fauxAssistantMessage("answer");
				},
			]);
			const result = await (await c.submit({ type: "input", content }, ctx)).wait(ctx);
			assert.equal(result.status, "done");
			assert.equal(request.match(/^\n\[ctx~[1-9]\d*\/64000 (.+) age=\d+s\]$/)?.[1], expected, request);
			const raw = (await c.entries({}, 1, undefined, ctx)).items[0]?.model?.[0];
			assert.ok(raw?.role === "assistant");
			return raw.usage;
		}

		function display(u: Usage) {
			const micros = priced ? 2 * u.input + 10 * u.output + u.cacheRead + 4 * u.cacheWrite : 0;
			assert.equal(Math.round(u.cost.total * 1e6), micros);
			return `${u.totalTokens - u.output}/${u.output}/${u.cacheRead}/${u.cacheWrite} $${priced ? `~${micros / 1e6}` : "?"}`;
		}

		const first = await ask("start", "prev=? $? sum*=? $?");
		assert.ok(first.cacheWrite > 0);
		const second = await ask("continue", `prev=${display(first)} sum*=${display(first)}`);
		assert.ok(second.cacheRead > 0 && second.cacheWrite > 0);
		// The host can incur the same spend again without appending an assistant entry.
		const key = `${model.provider}/${model.modelId}`;
		await c.commit((tx) => recordUsage(tx, c.id, "models", key, first), ctx);
		const ledger = await h.snapshot(UsageDoc, c.id, ctx);
		const total = ledger?.models[key];
		assert.ok(total);
		assert.equal(total.cost.total, first.cost.total + second.cost.total + first.cost.total);
		assert.equal(total.totalTokens, 2 * first.totalTokens + second.totalTokens);
		missing = true;
		await ask("finish", `prev=${display(second)} sum*=${display(total)}`);
		await ask("missing", `prev=? $? sum*=${display(total)}`);
		assert.doesNotMatch(JSON.stringify((await c.entries({}, 20, undefined, ctx)).items), /\[ctx~/);
	});
}
