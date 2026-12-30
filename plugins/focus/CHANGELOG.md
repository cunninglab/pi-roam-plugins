# Changelog

## [0.3.0]

- Keep main conversations limited to direct Bash and Code Mode while honoring explicit subagent `spawn({ tools })` allowlists and passing through structured `reply` on schema subagents. Direct `handoff` remains hidden and blocked across all conversations. No new permissions or storage migrations.

## [0.2.3]

- Mark a complete Bash result copied into an array note with its exit status. Keep the model's introduction separate. Do not apply this label to summaries, slices or text handoffs.
- Refuse a common missing `// @focus` marker before Bash starts. Explain that failed scripts do not commit `store` writes. A completed script with an invalid edit still commits them.
- Make the prompt example work before the first tool result. Add offline regressions for failures observed in independent live-provider sessions. No new tools, dependencies, access grants or migration.

## [0.2.2]

- Keep a rejected edit's returned data in the error result. Correct the draft without rerunning its commands. Only a marked Code Mode script can use `ctx` or apply `keep`.
- Block an identical Bash command in the immediately following edit when the preceding edit hid the call and its complete argument preview and `ok` status are available. This affects intentional repeats too. Use ordinary Bash or unmarked Code Mode for polling. No general deduplication or new permissions.
- Record online OpenAI and Z.AI checks separately from the synthetic regression suite. No credentials or online client are required to run the tests or the plugin.

## [0.2.1]

- Show how to trim stale results while doing the next step. Leave the decision to the model. Keep the original tools, grants and command behavior.
- Distinguish retaining all prior blocks from changing them. Accept reordered metadata keys and enforce the same string limit in notes, summaries and resets.
- Preserve a visible failure indicator when shortening failed tool results. Keep a standard Bash exit diagnostic once, even across repeated excerpts.
- Apply an intact proposal when only a nested tool's output was truncated. Surface the warning on the next request. Preserve script error line numbers.

## [0.2.0]

- Let a single opt-in Code Mode script select, reorder and annotate active blocks. Shorten individual tool results with summaries or exact text ranges. Retain the text-only handoff.
- Persist sparse native context edits. Protect them against concurrent compaction and preserve the underlying execution records.
- Send usage as a separate transient tail so fresh readings no longer modify a previous user message or result.
- Reserve `ctx` inside `// @focus` scripts for block metadata. No new tools, permissions, storage schema or external services.

## [0.1.0]

- Limit direct declarations and dispatch to the authorized subset of Bash and Code Mode.
- Accept a single model-written continuation at a native tool boundary. Preserve raw entries and accounting.
- Show estimated context, prior generation usage, conversation totals and elapsed time only on outgoing requests.
- Document native command deadlines and background execution. No job service or new tools.
