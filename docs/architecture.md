# One repository, separate products

**The unit people install is a plugin’s npm tarball.** The root is private, unversioned and never installed in Roam. The workspace is for developers.

| Boundary | Owner | Enforcement |
| --- | --- | --- |
| Repository | Root | One Git history, npm workspace lock, CI and `tooling/` |
| Module | `plugins/<slug>/` | Own native manifest, contracts, facets, state and tests. Check static TypeScript imports, including type-only imports. |
| Build | One workspace | `npm pack --ignore-scripts` on that folder. Compare npm’s file list with the plugin’s own entry points, imports and required metadata. |
| Release | One product | Its `package.json`, `plugin.json`, `CHANGELOG.md`, version directory and `<slug>/v<version>` tag |
| Runtime | Roam and one extracted folder | No workspace links, sibling requirements or extra runtime dependencies. Install and switch each product on a clean host. |

## Why npm and source packages

The Roam SDK ships a native generator, Node test loader, TypeScript settings and Biome rules. Its plugin authoring guide (`node_modules/@earendil-works/pi-roam/docs/writing-plugins.md`) describes the source package format. Roam finds facets by filename and compiles them for the server, worker and browser. Shipping a separate JavaScript bundle could replace the host's copy of React or break contract identity. Development dependencies are pinned in the workspace manifests. Only the host SDK is a peer. The root pins the integration host; each plugin’s peer range must cover that host and its own SDK pin.

Native workspaces hoist the existing tools and preserve the established `npm pack` format. pnpm would require a second package-manager installation and a lock migration. We have no build graph that needs a scheduler, and no product needs a common runtime. Each product keeps its native flat layout and tiny config files extending the SDK, so its config has no `../../` dependency.

## What can be shared

Share checks, packaging and isolated lifecycle tests. Keep product prompts, data models, UI, permissions, simulated responses and compatibility decisions local. Both the server and browser tests for Sidechat use simulated providers; those scripts are not in the package. Prefer the SDK’s test helpers before extracting a fixture. When a second product needs the same thing, extract only a proven development-time helper. A runtime library needs a separate distribution decision, a change to the package gate and an install test without the checkout.

The import check reads TypeScript’s parsed imports. It is a guardrail, not a sandbox for arbitrary code. List extra native Markdown pages individually in the product’s npm `files`, for example `docs/usage.md`. Other assets read outside static imports, new entry point shapes and runtime dependencies need an explicit update to `tooling/boundaries.mjs` and a test. Do not bypass a missing file by adding the entire repository to `files`.

## Sidechat migration

`cb7aa7a` is the original Sidechat root. Commit `a584774` moves that exact tree to `plugins/sidechat/`. The root now owns the lock and ignore rules. Use `git log --follow -- plugins/sidechat/worker.ts` to cross the move. The v0.1.0 package retains `cunninglab.sidechat`, npm name `pi-roam-sidechat`, its original MIT license and its original installation procedure. A repository migration does not upgrade an installed plugin.
