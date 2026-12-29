# Develop and test

Run this guide’s commands at the workspace root. A product README assumes its own directory. For example, run the standalone Sidechat source instructions from `plugins/sidechat/`, not here. The reference setup is Linux, Node 26.15.1, npm 11, `tar` and Chromium. Set `CHROMIUM_BIN` to the browser executable if discovery fails. A running Pi, credentials and a model subscription are not required.

| Task | All products | Example for one product |
| --- | --- | --- |
| Install locked development tools | `npm ci --ignore-scripts` | Same command once per checkout |
| Type, lint, metadata, import and Roam checks | `npm run check` | `npm run check -- sidechat` |
| Tooling tests and product suites | `npm test` | `npm test -- sidechat` |
| Format | `npm run format` | `npm run format -w plugins/sidechat` |
| Build the installable source tarball and checksum | `npm run build` | `npm run build -- sidechat` |
| Verify existing output | `npm run verify` | `npm run verify -- sidechat` |

`npm run` lists scripts. `npm run test:page -w plugins/sidechat` runs just Sidechat's browser driver. For an npm file-list preview use `npm pack --dry-run --ignore-scripts -w plugins/sidechat`. Prefer `build` for distribution: it checks the contents and writes a versioned directory. Don't use bare `npm pack` at the root.

`verify` compares the existing archive to a fresh pack from the same source and toolchain, verifies the checksum and checks the unpacked folder. It runs each product’s `npm test` with `ROAM_TEST_PLUGIN_DIR` pointing at that folder. Sidechat passes it to the SDK’s isolated worker and page tests. Each archive gets its own temporary loopback Pi for install, disable, enable and removal. With multiple products a final fresh Pi installs all of them, toggles them in turn and uninstalls them. Both checks inspect the state of every selected plugin after each action. A stale archive is an error. Rebuild after editing shipped files. The scaffold’s native counter tests exercise its server and component; add product-specific packaged tests as the example becomes a product.

## Create a plugin

In a development checkout, replace `reading-list` with a new lowercase slug. Do not run the host's bare `plugin new`: when a Pi is running it can also install the generated plugin.

```sh
npm run create-plugin -- reading-list
npm install --ignore-scripts
npm run check -- reading-list
npm test -- reading-list
npm run build -- reading-list
npm run verify -- reading-list
```

The wrapper runs the pinned native generator with a fresh `HOME` and `--dir`. It creates `plugins/reading-list/`, ID `cunninglab.reading-list`, package `pi-roam-reading-list`, version `0.1.0`. `npm install` registers the new workspace in the root lockfile. Commit that diff with the plugin. No central runtime registry or CI matrix needs editing.

Replace the counter example with the product. Keep its server and browser tests meaningful, declare only required built-ins and use synthetic providers. Check user instructions, permissions, storage and compatibility. Add the product to the root catalog. Repeat the scoped commands, then run the whole suite for changes affecting other products. For a throwaway experiment use a disposable checkout, never a real plugin directory.

## Test scope

Run scoped checks for changes inside a single plugin. For a change to the lock, SDK pin, tooling, workflow or a shared policy, run all products. CI is intentionally exhaustive at this size. It runs the tooling tests once and the product suites inside `verify`, so it does not run the same browser suite twice. Test changes to the generator by creating a second plugin in a disposable checkout, then use unscoped build and verification to exercise coexistence.
