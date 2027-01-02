# Poneglyph Repository Addendum

Repo-specific only: the global doctrine reaches Codex via `$CODEX_HOME/AGENTS.md` and Claude via
root `CLAUDE.md`; Claude reads this file through `.claude/CLAUDE.md`.

- The repo `.claude/` is the source of the global layer, linked from `~/.claude/` (Windows: junctions,
  file copies). What each host installs and how to check it: `.claude/docs/harness-adapters.md`.
- A file saved in the installed checkout is live in every open session at once. Work in a worktree and
  deploy as `.claude/commands/sync-poneglyph.md` says: pull request, green CI, merge, pull, sync.
- Generated files (`~/.claude/settings.json`, Codex `AGENTS.md`, the style twin, the router agent) and Windows
  copies change only through a sync; never edit them by hand. The project `.claude/settings.json` is hand-edited.
- Global Claude config goes in `.claude/settings.global.json`; the project `.claude/settings.json` stays hook-free.
- After behavioral config changes, run `bun run doctor`.
- After touching a plugin, run `bun test ./plugins/<name>/tests/*.spec.ts` and `claude plugin test plugins/<name>`:
  `bun run test`, `doctor` and the pre-commit hook cover only `.claude/`.
- Sync status: `bun .claude/commands/sync-poneglyph.ts --status`.
- Registration is not execution evidence: Codex hooks need native trust, and Grok ignores passive hook
  stdout.
