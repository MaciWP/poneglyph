---
description: "Syncs Poneglyph into every installed harness (Claude Code, Codex, Grok Build, Antigravity, FreeHand): detects them, asks once, runs the per-host engines in order."
argument-hint: "[--status|--execute] [--backup] [--force] [--allow-dirty] [--hosts claude,codex,grok,agy,freehand|all] [--no-validate]"
---

# Sync Poneglyph

Installs or refreshes the global Poneglyph layer in every harness on this machine. Run it from the
canonical Poneglyph checkout; `--help` explains every option.

```bash
bun .claude/commands/sync-poneglyph.ts                              # preview, changes nothing
bun .claude/commands/sync-poneglyph.ts --status                     # state of every host
bun .claude/commands/sync-poneglyph.ts --execute --backup --force   # the real sync, no prompt
```

The sync is the last step of a deploy. A saved file in the installed checkout is live in every open
session at once, so changes are made in a worktree, and reach it only merged:

1. Worktree with its own branch, and `bun install` there, or its commits run without the hooks.
2. Commit, push and pull request, each when the user asks for it. CI green and `Skill(pr-review)` clean.
3. Merge, then `git pull --ff-only` in the installed checkout, the sync, and `bun run doctor`.

To undo a deploy, revert the merge and pull again. For the sync itself:

1. **Preview.** Tell the user what it would change. `--execute` stops when the checkout is not on
   `main`, has commits its remote lacks or has unsaved files, and names them: they belong to some
   session, so never stash or discard them. `--allow-dirty` is for an emergency the user declares; `--force` does not skip the check.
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
