# Sidechat

## [0.2.0]

- Complete native skills and prompt templates in Sidechat with `/`, `$` and `@`. The worker expands them for one reply without changing the saved question or adding tools. Use `/skill:name` to request a skill explicitly. Main-only commands stay in the main conversation.
- Keep the answer visible while the request finishes. Preserve text selections across Markdown updates when the selected text can be located.
- Keep the question field in view on long replies. Remember reading positions by thread, and keep keyboard focus on the tabs during arrow navigation.
- Show the session model beside the source while the worker checks it. Keep Ask disabled until the snapshot is ready.
- Match stops and updates to individual requests. Show the trailing part of a burst even if the provider pauses.
- The internal thread remote now uses version 3 (adding `toolResult` snapshots and grant-gated read-only workspace tools `read`, `list_files`, and `grep_text`, and requiring `pi.tools` and `pi.mentions`). Upgrade both facets together. Save replies before updating and reload the page afterward.

## [0.1.0]

- Open a side question with **btw** or Alt+/. Inspect the source before asking.
- Continue from any answer without changing its parent thread. Stop one reply while the main task runs.
- Insert a full answer or a selection into the main draft. Nothing sends automatically.
- Keep drafts and completed exchanges across layout changes within the page. Reloading clears them.
