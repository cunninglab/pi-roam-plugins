# Release one plugin

A release is one plugin, not a workspace snapshot. A local build needs no Git remote, secrets, tag or registry login. Use a clean checkout and the same Node and npm versions for packing and verification.

1. Choose one slug. For a product change update only its npm version, matching `plugin.json` version, `## [version]` section in `CHANGELOG.md`, and installation examples. Review the SDK peer range and document the tested host version. For stored data changes include the Roam migration and an upgrade test. Update the root lock with `npm install --ignore-scripts`. Review its diff for unrelated changes.
2. Run the release gate below. Inspect the list for anything users should not receive. The `.tgz` contains TypeScript source and its own docs, not tests, development dependencies or a second product. Treat `dist/` as generated output. Rebuilding the same version replaces its local files. Never replace a published artifact.
3. When authorized, commit and tag the verified revision as `<slug>/v<version>` (for example `sidechat/v0.1.0`). Check existing tags first. Do not move one. Use that product's changelog section as release notes, including compatibility, data migrations and rollback limits.

```sh
npm ci --ignore-scripts
slug=sidechat
npm run check -- "$slug"
npm test -- "$slug"
npm run build -- "$slug"
npm run verify -- "$slug"
version=$(node -p "require('./plugins/$slug/package.json').version")
release="dist/$slug/$version"
archive="$release/pi-roam-$slug-$version.tgz"
tar -tzf "$archive"
(cd "$release" && sha256sum -c SHA256SUMS)
```

## Distribution options

- **Local**: give the user the checked `.tgz` and `SHA256SUMS`. Follow the plugin README to extract into a new, permanent folder on the intended host. No npm install in that folder. The folder is the source. Do not point Roam at this repository or its development dependencies.
- **GitHub Releases**: after separate approval to publish, attach exactly those two files to that plugin's tag. GitHub's generated source ZIP is not the installer. Add repository metadata once a real public repository exists.
- **npm**: verify package ownership, name availability and access before the first publication. With explicit authorization use `npm publish "$archive" --access public --ignore-scripts`. Publish the checked tarball, not the root or every workspace. After publication a user may install `npm:pi-roam-<slug>@<version>` as a Pi Roam source. Registry publication and that transport are not part of local verification.

For a folder upgrade keep the old version, export transient work and follow the plugin’s instructions to remove the old source and install the new folder. Roll back by reversing those steps if the stored data remains compatible. Do not remove another product or assume uninstall deletes its data. Never use a live Pi for a release rehearsal.
