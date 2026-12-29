import { constant, defineFacet, invalid } from "@earendil-works/pi-roam/v1";
import type { ModelProviderInfo, ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";
import { fauxProvider, thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	ModelDefinitions,
	ModelRows,
	modelDefinition,
	modelInfo,
	modelRows,
} from "@earendil-works/pi-roam/v1/server/providers";
import { FixtureProvider, fixture } from "./contract.ts";

const model = fauxProvider().getModel();
const Rows = fixture.local("rows", { version: 1, params: {}, members: { rows: ModelRows } });

export default defineFacet((host, self) => {
	host.serve(Rows, (_params, object) => ({ rows: modelRows(object, constant([modelInfo(model)])) }));
	thingServer(host, FixtureProvider, {
		implement: ({ self: object }) => ({
			info: constant<ModelProviderInfo>({
				providerType: model.provider as ProviderTypeId,
				providerName: "Sidechat fixture",
				method: "api_key",
				status: "signedIn",
				catalog: { kind: "listed" },
			}),
			models: object.list("models", object.get(Rows, {}).rows).value,
			authorize: async () => ({ auth: { apiKey: "synthetic-only" } }),
			modelsRefreshedAt: constant({ kind: "none" }),
			promptCache: constant({ retention: "short", warm: false }),
			signInAgain: unsupported,
			refreshModels: unsupported,
			setPromptCache: unsupported,
		}),
	});
	self.contribute(ModelDefinitions, [
		{
			kind: FixtureProvider.name,
			definition: async (_thing, id) => (id === model.id ? modelDefinition(model) : undefined),
		},
	]);
});

async function unsupported(): Promise<never> {
	throw invalid("args", "The test provider has no configuration");
}
