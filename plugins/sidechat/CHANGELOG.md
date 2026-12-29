# Sidechat

## Unreleased

- Keep the answer visible while the request finishes. Preserve text selections across Markdown updates when the selected text can be located.
- Keep the question field in view on long replies. Remember reading positions by thread, and keep keyboard focus on the tabs during arrow navigation.
- Show the session model beside the source while the worker checks it. Keep Ask disabled until the snapshot is ready.
- Match stops and updates to individual requests. Show the trailing part of a burst even if the provider pauses.
- The internal thread remote now uses version 2. Upgrade both facets together. Save replies before updating and reload the page afterward.

## [0.1.0]

- Open a side question with **btw** or Alt+/. Inspect the source before asking.
- Continue from any answer without changing its parent thread. Stop one reply while the main task runs.
- Insert a full answer or a selection into the main draft. Nothing sends automatically.
- Keep drafts and completed exchanges across layout changes within the page. Reloading clears them.
