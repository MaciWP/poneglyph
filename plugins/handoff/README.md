# Handoff

Native Claude Code mod that watches for session degradation or plan switches, writes a
structured 8-section handoff document (mode `0600`, secrets scrubbed), clears the session,
and resumes automatically. Agentic OS is not required.

## Load

Listed in `.claude-plugin/marketplace.json`. Enable `handoff@poneglyph` in
`.claude/settings.machine.json`, run `sync-poneglyph`, then `claude plugin install
handoff@poneglyph`.

## Triggers

- **Language drift (`english-drift`)**: reuses Robin's per-answer `languageOf` verdict via
  `$.robin.status()`; fires after `HANDOFF_ENGLISH_STREAK` (default `2`) consecutive strong
  English answers unless the user prompt explicitly requested English.
- **Robin canary lost (`robin-lost`)**: fires when `$.robin.status().lost` is `true`
  (2 consecutive answers without `ROBIN:`).
- **Workboard plan switch (`workboard-plan-switch`)**: fires when `$.workboard.plan()` records
  a non-empty `replace: true` plan with disjoint task IDs and titles.
- **Workboard plan end (`workboard-plan-end`, optional)**: fires on plan completion only when
  `HANDOFF_ON_PLAN_END=1`.
- **Pre-compaction limit (`pre-compact` / `compact-limit`)**: fires right before compaction `N`
  (`HANDOFF_COMPACT_LIMIT`, default `2`) once `compactions >= N - 1` and effective context fill
  reaches `HANDOFF_PRE_COMPACT_PCT` (default `80` %), with `compactions >= N` as backstop.

## Document and Fallback

Documents are written to `~/.cache/poneglyph/handoff/<project-slug>/handoff.md` with mode
`0600` (plus up to 10 timestamped archives). Primary writer uses `$.model.fork` (warm cache);
fallback uses `$.model.complete({ model: "opus", effort: "low" })`. If `$.command.run({
command: "clear" })` is disabled (`HANDOFF_AUTO_CLEAR=0`), rejects, times out (10 s), or leaves
the session id unchanged, the mod degrades to an `AbovePrompt` banner + `/clear` draft fill and
auto-resumes once the user runs `/clear`.

## Verification

```sh
claude plugin validate plugins/handoff
claude plugin test plugins/handoff
bun test plugins/handoff/tests/core.spec.ts
```
