# Pi Roam plugins

Independent, open-source plugins for Pi Roam. Install only the plugin you want. Each has its own permissions, version and release archive. There is no shared runtime to install.

| Plugin | What it does | Status | Install |
| --- | --- | --- | --- |
| [Focus](plugins/focus/README.md) | Let the model edit working context in place, use native background commands and see request costs. Main sessions declare only Bash and Code Mode directly; subagents honor explicit tool grants and structured `reply`. | Local trial for Pi Roam 1.12.0 | [Archive instructions](plugins/focus/README.md#install) |
| [Sidechat](plugins/sidechat/README.md) | Ask a side question while the main agent works. Bring back only the text you choose. | Local trial, tested on Pi Roam 1.12.0 | [Archive instructions](plugins/sidechat/README.md#install-a-release-archive--安装) |

只安装你需要的插件即可。不必克隆整个仓库，也不必安装公共运行时。[Focus](plugins/focus/README.md) 允许模型局部编辑工作上下文，保留执行历史。Sidechat 支持简体中文，见[安装与数据说明](plugins/sidechat/README.md)。

The first release is available as a local build, not a public download yet. Use a trusted, single-plugin `.tgz` and check its SHA-256 before following that plugin’s README. The repository root and GitHub's automatic source archives are not plugin installers.

## Work from source

Use Node 26.15.1, npm 11, `tar` and Chrome or Chromium. From the repository root:

```sh
npm ci --ignore-scripts
npm run check -- sidechat
npm run build -- sidechat
npm run verify -- sidechat
```

`build` creates the installable package and checksum in `dist/sidechat/<version>/`. `verify` tests it on an isolated Pi. Sidechat’s “Build and test from source” commands run inside `plugins/sidechat/` in a source checkout, not in the extracted installation folder. In particular, never run bare `npm pack` at the root. Omit `-- sidechat` to process every plugin. See [development](docs/development.md), [architecture](docs/architecture.md), [release steps](docs/releasing.md) and [contributing](CONTRIBUTING.md).

MIT licensed. These are third-party plugins, not part of Pi Roam.
