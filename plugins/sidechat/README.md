# Sidechat

Ask a question while your main agent keeps working. For example, select a migration plan and ask “Which step loses writes if it fails?” Branch from the answer to compare two fixes. Insert only the sentence you want in your main draft.

在主任务运行时，选中一段对话，点 **btw** 或按 **Alt+/**。先检查来源，再提问。可以从某条回复另开分支，也可以只把选中的一句插回主草稿。不会自动发送。刷新页面会清空旁支，请先复制需要保留的内容。

This is a third-party plugin for the **Coding app** in Pi Roam, not a Pi terminal extension. Tested with Pi Roam 1.12.0, Node 26.15.1 and Chromium on Linux. You need permission to send in the session and a configured model.

## Install a release archive · 安装

Use a trusted copy of `pi-roam-sidechat-0.2.0.tgz`. Plugins run code on your Pi. Review the source and compare the archive with the publisher’s checksum before installing. No npm listing is required.

在运行 Pi Roam 的机器上，从压缩包所在目录执行以下命令。安装后请保留解压目录。请勿在此目录运行 `npm install`。如有多个 Pi，请为安装和卸载命令指定同一个 `--pi <name>`。

```sh
dir="$HOME/pi-roam-addons/sidechat-0.2.0"
mkdir -p "$HOME/pi-roam-addons"
mkdir "$dir" &&
  tar -xzf pi-roam-sidechat-0.2.0.tgz --strip-components=1 -C "$dir" &&
  pi-roam plugin check "$dir" &&
  pi-roam plugin install "$dir"
```

Run this on the machine hosting a running Pi. Confirm the folder when prompted. Keep that directory in place. For a named Pi, append `--pi <name>` to install, list and remove. Confirm that `pi-roam plugin list` shows `cunninglab.sidechat` as **on**. Open a session in Coding and look for **btw** beside Send.

**Remove:** `pi-roam plugin remove "$HOME/pi-roam-addons/sidechat-0.2.0"`. To upgrade, copy any replies you need, remove the old source, then install the new archive in a separate versioned folder. To roll back, remove the new source and install the previous folder again. Removing a plugin does not delete Roam's task records or provider logs.

## Ask and bring back an answer

1. Click **btw** or press **Alt+/**. Select text in the main transcript first to start a thread about that selection. Check **Source** to see what will go to the model. Before asking, you can choose one message, refresh from main, or choose **No source**.
2. Press **Enter** to ask, **Shift+Enter** for a new line. **Stop** affects that answer only. With a completed answer the source stays fixed. Use **+** for fresh context. If you changed the main model, choose **Source → Refresh model**. Review the new model before asking again. **Branch here** copies the thread up to that reply, not the later turns.
3. **Insert reply** uses the full Markdown. Highlight part of a rendered answer for **Insert selection**. These use the main composer’s insertion behavior. Check the draft before you send. **Escape** returns to chat. If the composer is unavailable, copy instead.

The model name appears beside **Source**. You can type while the worker checks the model and loads the source. **Ask** stays disabled until both are ready. A name alone does not mean you can send. If the model changes during a reply, refresh it and review the source before asking again.

Scroll up or select text to pause following the reply. Scroll to the end to follow again. Use the arrow keys on the thread tabs to switch without leaving the tab bar. After a stop or error, check the partial answer and your draft before retrying. Sidechat never retries automatically.

模型名称在输入框上方。你可以先打字，等来源和模型确认后再提问。向上滚动或选中文字时，回复不会自动跟到末尾。切换分支后再回来，可以继续读。停止或失败后请检查草稿，插件不会自动重试。

## Skills and prompt templates · 技能和提示词模板

Start a question with `/` to list native prompt templates and skills. Choosing a template inserts `/compare `; choosing a skill inserts `/skill:review `, even if a template or main command has the same name. Main-only commands are excluded from template suggestions. `/compare old new` fills a matching template with its arguments. If there's no matching template, Sidechat looks for a skill of that name. Use `$review` or `/skill:review` to request a skill explicitly, or write `Check this with @review` to include one inline. Unknown slash commands and unknown `@words` stay plain text. Missing explicit skills and main-only commands such as `/compact` show an error without calling the model.

Amounts such as `$100` and environment variables such as `$HOME` stay literal. Use `/skill:HOME` to request that skill. If expansion exceeds 64,000 UTF-16 units, Sidechat marks truncated content and keeps your question or template arguments. Blank template results fail without calling the model.

Use ↑/↓ to highlight a suggestion, then Tab, Enter or a click to insert it. Escape dismisses the list first. Add arguments after the space and press Enter to ask.

Pi Roam controls discovery and access through **Skills** and **Prompt templates** settings. Skills come from `~/.config/pi/skills`, `~/.agents/skills`, `.pi/skills` and `.agents/skills`; templates come from `~/.config/pi/prompts` and `.pi/prompts`. Expansion applies only to the current reply. Skills cannot grant Sidechat permission to run commands, write files or start subagents.

## What leaves the page · 数据范围

Opening the pane requests a snapshot from your session worker, not a model answer. The worker looks through at most 192 recent records for up to 24 committed user messages, assistant replies and tool results. Tool results include only text, stripped of control characters except newlines and capped at 4,000 characters each. The snapshot skips reasoning, attachment data and expanded mentions. The default uses up to six recent texts. Explicit selections use the highlighted transcript text instead, so inspect the preview for sensitive information.

On **Ask**, the worker sends the frozen source (up to 12,000 characters), question (6,000 typed, up to 64,000 after the worker includes skill and template text; history keeps the typed question) and up to eight previous exchanges (first 1,200 characters per question and 2,400 per answer) to the session’s configured provider. Limits count UTF-16 units. Each model turn is capped at 4,096 output tokens and 24,000 answer characters. It does not read the unsent main draft. Each request can cost money, even if you stop it. Provider retention and host logging policies still apply.

When the session grants coding tools and enables `read`, the model can inspect the workspace even with **No source** selected. File contents, images and search results can go to the provider. Sidechat checks the grant before each turn and call. It never offers shell commands, edits or writes. Each question allows up to eight model turns and 16 tool calls:

- `read` returns numbered text or an image using the session’s native read limits.
- `list_files` lists up to 64 entries (8 KiB) recursively, excluding `.git` and `node_modules`.
- `grep_text` searches for literal text in one file or the same bounded listing. It reads up to 128 KiB per file, skips data containing NUL and returns at most 50 matching lines or 8,192 characters. A missing match does not rule out a match beyond these limits.

Sidechat keeps drafts and history in page memory, not a separate saved conversation. The download button saves the current thread, including its source and draft, to a local text file. Delete a thread to discard its in-page copy. Other branches keep their own copies. Reloading the page clears them all. Closing or remounting the pane may interrupt an active reply. The worker uses a background task with a random identifier, not question or answer text, as its durable input. It does not resume that request after a restart. Text you insert into the main draft follows Roam’s usual draft and conversation rules.

点击提问后，来源、问题和最近最多八轮旁支问答会发给当前会话的模型提供商，可能产生费用。来源可包含工具结果。会话授权读取时，即使不选来源，模型也能查看工作区文件、图片和搜索结果。旁支不会修改文件或读取主草稿。选区也可能包含敏感信息，请先检查。服务商和宿主各自的日志与留存策略仍然适用。

## Build and test from source

Use a separate checkout with npm, `tar` and Chromium (`CHROMIUM_BIN` if needed). The npm package ships TypeScript source. Roam supplies the runtime dependencies. Loading a development checkout with its own SDK under `node_modules` can fail Roam’s plugin boundary check. Install the unpacked artifact instead.

Run these commands at the workspace root in a clean checkout:

```sh
npm ci --ignore-scripts
npm run check -- sidechat
npm test -- sidechat
npm run build -- sidechat
npm run verify -- sidechat
```

Tests use an isolated SDK server, synthetic providers and Chromium. They load an unpacked archive, not the source folder. Set `ROAM_TEST_PLUGIN_DIR` to the absolute path of a different unpacked archive for the page tests or benchmark. The worker test needs a matching remote contract.

```sh
out=$(mktemp -d)
echo "$out"
SIDECHAT_SHOTS="$out/ui" SIDECHAT_TIMING=1 npm run test:page -w plugins/sidechat
SIDECHAT_FRAMES="$out/frames" SIDECHAT_HANDOFF_MS=2350 npm run test:page -w plugins/sidechat
SIDECHAT_SAMPLE="$out/soak.json" npm run test:soak -w plugins/sidechat
SIDECHAT_SAMPLE="$out/sample.json" npm run bench -w plugins/sidechat
```

The frame test delays the worker method's return in a temporary copy, after the terminal update. It does not modify the archive. Never compare benchmark results from instrumented copies. The soak test creates and deletes 72 threads and waits past the SDK's hold period. It checks DOM nodes and listener counts, not all memory use.

`SIDECHAT_TIMING` measures Alt+/ to a focused input on the next observed animation frame. The benchmark separately measures first open, reopen, model text, enabled Ask, a verified 19,871-unit answer and browser heap after collection. Set `SIDECHAT_KEYBOARD=1` to use Alt+/ instead of a click. Set `SIDECHAT_STEP=5`, `2` or `1` for the requested delay in milliseconds between chunks. Report gaps and sample variation alongside throughput. Animation callbacks do not prove that a frame reached the screen.
