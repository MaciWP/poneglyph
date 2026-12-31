---
description: "Syncs Poneglyph into every installed harness (Claude Code, Codex, Grok Build, Antigravity, FreeHand): detects them, asks once, runs the per-host engines in order."
argument-hint: "[--status|--execute] [--backup] [--force] [--hosts claude,codex,grok,agy,freehand|all] [--no-validate]"
---

# Sync Poneglyph

Installs or refreshes the global Poneglyph layer in every harness on this machine. Run it from the
canonical Poneglyph checkout; `--help` explains every option.

```bash
bun .claude/commands/sync-poneglyph.ts                              # preview, changes nothing
bun .claude/commands/sync-poneglyph.ts --status                     # state of every host
bun .claude/commands/sync-poneglyph.ts --execute --backup --force   # the real sync, no prompt
```

1. **Preview**, and look at `git status`: the sync installs whatever is on disk, other sessions'
   unfinished edits included. Tell the user what it would change.
2. **Execute** only if the user asked for the sync; a preview is not a sync. Always with `--backup`:
   without it an engine stops when a file, folder or link of the user's is in the way. The replaced
   `settings.json` is always saved.
3. **Report** each host from the final summary, and what still needs a person: a new session to load
   the changes, and trust in Codex `/hooks` for a new or changed hook.

## Reading the result

- `stale` or `missing`: usually a sync is pending, because the source changed or a skill was removed.
- `local` or `conflict`: something there is not what the sync installs. Look at it before replacing it.
- `A different Poneglyph native hook is installed`: compare its command with this checkout
  (`.claude/docs/harness-adapters.md`).
- A choice made with `/model`, `/effort` or `claude plugin install` is lost in the next sync.
  `--status` warns with "differs from the repo's settings". Copy it to `settings.global.json` or `settings.machine.json` first.
- Claude always runs first, because the other hosts reuse what it generates. When one host fails, an
  `--execute` stops there and the rest are not run.

Not installed: `plans/`, `evals/`, `rules/paths/`. On Windows, FreeHand
syncs only inside WSL2.

## One host only

`--hosts codex` picks hosts.
