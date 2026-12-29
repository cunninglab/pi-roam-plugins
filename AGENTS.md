# Pi Roam plugins

Build independent products. A user installing one archive must not need this checkout, another product, its permissions, or a separate runtime.

- `plugins/<slug>/` owns one npm package, native `plugin.json`, contracts, facets, permissions, tests, README and changelog. Keep the native filenames. Change a product inside its folder. No imports across products, including type-only imports.
- `tooling/` is development-only. The private root owns npm workspaces, one lockfile and CI. Keep SDK configuration in native plugin configs. Read [architecture](docs/architecture.md) before changing boundaries, dependencies or packaging. Extract only demonstrated reuse.
- Never connect a test or scaffold to a real Pi. Use SDK test servers and synthetic model providers. For lifecycle operations use `npm run verify`, which uses an isolated home and fresh `--dir`. Do not run bare `pi-roam plugin new`, install, apply, switch, remove, stop or restart against a user's Pi.

## Work from the root

1. Inspect Git status. Preserve existing work and releases. Run `npm ci --ignore-scripts` on a clean checkout.
2. For a new product run `npm run create-plugin -- <slug>` then `npm install --ignore-scripts`. Follow [development](docs/development.md) for naming, replacing the example, updating the catalog and testing browser behavior.
3. Run `npm run check -- <slug>`, `npm test -- <slug>`, `npm run build -- <slug>` and `npm run verify -- <slug>` in order. Omit the selector for changes to tooling, dependencies, CI or shared policy. Check generator changes with a temporary second product outside the working checkout.
4. For a release follow [releasing](docs/releasing.md). Bump only the target product. Keep npm and manifest versions equal. Use `<slug>/v<version>`. No public release, tag, push or live installation without separate authorization.

Done means the requested behavior was observed, the applicable checks passed, the verified archive contains only the intended product, docs describe the resulting workflow and the diff contains no accidental products, secrets, generated artifacts or unrelated edits. Report failed or unrun gates explicitly.
