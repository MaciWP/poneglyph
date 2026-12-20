---
description: "Syncs Poneglyph into every installed harness (Claude Code, Codex, Grok Build, Antigravity, FreeHand): detects them, asks once, runs the per-host engines in order."
argument-hint: "[--status|--execute] [--backup] [--force] [--hosts claude,codex,grok,agy,freehand|all] [--no-validate]"
---

# Sync Poneglyph

One command installs (or refreshes) the global Poneglyph layer in every harness present on
this machine, so every project on it gets the same skills, commands, rules, hooks and style.

```bash
bun .claude/commands/sync-poneglyph.ts                          # preview
bun .claude/commands/sync-poneglyph.ts --status                 # current state per host
bun .claude/commands/sync-poneglyph.ts --execute --backup       # sync, one confirmation
bun .claude/commands/sync-poneglyph.ts --execute --backup --force   # no prompt (CI / agents)
```

## Detection

A host counts as **installed** when its CLI resolves on PATH **or** its config home exists.

| Host | CLI | Config home(s) | Engine |
|------|-----|----------------|--------|
| Claude Code | `claude` | `~/.claude` | `.claude/scripts/sync-claude.ts` |
| Codex | `codex` | `~/.codex`, then `$CODEX_HOME`; one run per existing profile (the shared default first: an account profile may link its `AGENTS.md` to it) | `.claude/scripts/sync-codex.ts` |
| Grok Build | `grok` | `~/.grok` | `.claude/scripts/sync-grok.ts` |
| Antigravity | `agy` | `~/.gemini/config` (installed: the CLI or `~/.gemini/antigravity-cli`, as Gemini CLI shares `~/.gemini`) | `.claude/scripts/sync-agy.ts` |
| FreeHand | `freehand` | `~/.freehand` (macOS, Linux; on Windows only inside WSL2) | `.claude/scripts/sync-freehand.ts` |

The command prints the detected set as a table (host · CLI · targets · action) before doing
anything. `--hosts` overrides detection (`--hosts claude,codex` or `--hosts all`). Nothing
detected → it says so and exits without changes.

## Order and dependencies

Engines run sequentially, fail-fast, always in this order: Claude → Codex → Grok →
Antigravity → FreeHand. Codex, Antigravity and FreeHand embed the style twin the Claude
engine regenerates, and Grok reuses `~/.claude`, so selecting any of them always syncs
Claude first (the command tells you).

1. **Claude**: links `~/.claude/*`, generates `~/.claude/settings.json` (base + machine
   overlay, validated by `claude doctor`) and regenerates the style twin
   `.claude/system-prompts/poneglyph-sp.md`.
2. **Codex**: generates `AGENTS.md` (doctrine + twin), links the core skills, generates
   `$name` command entrypoints and the native hooks; removes generated wrappers whose
   command does not exist. Once per profile.
3. **Grok**: links the style twin and installs its native hook.
4. **Antigravity**: generates `AGENTS.md`, links the core skills and installs the native hook
   group in `~/.gemini/config`.
5. **FreeHand**: generates `AGENTS.md`, links the core skills and the shared commands, and
   installs the native `pre_bash` hook in `~/.freehand`. Antigravity and FreeHand share one
   engine (`lib/agents-md-host.ts`).

A failing engine stops the run; the summary shows 🟢 ran / 🔴 failed (exit code) / ⚪ not run.

## Options

| Option | Description |
|--------|-------------|
| *(none)* | Preview: each engine shows what it would change |
| `--status` | Current state of every detected host |
| `--execute` | Apply changes; asks once for the whole set |
| `--backup` | Save existing content before replacing; Codex, Grok, Antigravity and FreeHand **require** it when a target already exists |
| `--force` | Skip the confirmation; **required** without an interactive terminal (exit 2 otherwise) |
| `--hosts LIST` | Override detection: `claude,codex,grok,agy,freehand` in any combination, or `all` |
| `--no-validate` | Skip the `claude doctor` acceptance check of the generated settings.json (Claude only) |

The orchestrator asks once and then passes `--force` to every engine.

## Engine-only flags

Per-host operations that do not make sense for the whole set stay on the engines:

| Engine | Flags | Purpose |
|--------|-------|---------|
| `bun .claude/scripts/sync-claude.ts` | `--check` · `--unlink` · `--validate-hooks` · `--method auto\|symlink\|junction\|copy` | System/permission check, remove links, verify hook paths, force a link method |
| `bun .claude/scripts/sync-codex.ts` | `--unlink --backup` | Remove Poneglyph entries from one profile (`CODEX_HOME` selects it) |
| `bun .claude/scripts/sync-grok.ts` | `--home-dir PATH` | Install into a disposable Grok home |
| `bun .claude/scripts/sync-agy.ts`, `sync-freehand.ts` | `--home-dir PATH` | Install into a disposable home |

Each engine prints its help with `--help`.

## What the Claude engine syncs

| Item | Contents |
|------|----------|
| `skills/` `commands/` `hooks/` `output-styles/` `scripts/` | Whole-folder links (junctions on Windows, symlinks elsewhere) |
| `rules/` `docs/` | Per-entry links; project-only entries (`test-policy.md`, `docs/local-model/`) stay out of the global layer |
| `plans/templates/` | `/flow-lifecycle` document templates, global fallback outside poneglyph |
| `CLAUDE.md` `loop.md` | Global instructions and the default `/loop` prompt |
| `settings.json` | **Generated** real file: `.claude/settings.global.json` deep-merged with the ignored `.claude/settings.machine.json` |

Not synced: `plans/` (except `templates/`), `evals/`.

## Multi-OS

| OS | Default link method | Required permissions |
|----|---------------------|----------------------|
| Windows | Junction (folders) · copy (files) | None |
| Windows (Developer Mode) | Symlink | Developer Mode ON |
| macOS / Linux | Symlink | User permissions |

`bun .claude/scripts/sync-claude.ts --check` reports OS, Developer Mode and whether links can
be created, with recommendations. Codex profiles on Windows install skills as junctions and
`AGENTS.md` as a generated file; Grok's twin is a checked copy.

## Troubleshooting

| Symptom | Fix |
|---------|-----|
| `No interactive terminal and --force not set` (exit 2) | Re-run with `--force` |
| Codex, Grok, Antigravity, FreeHand: `requires --backup` | A target already exists; add `--backup` |
| `A different Poneglyph native hook is installed` | The hooks point at another checkout. Sync only from the canonical checkout, or remove the stale handlers first (see `docs/harness-adapters.md`) |
| Windows: symlinks unavailable | Junctions are automatic; enable Developer Mode or use `--method copy` on the Claude engine |
| Conflicting links | `--status` shows where they point; `--execute --backup` replaces them with a backup |

Registration is not activation: Codex hooks need trust in its `/hooks`, and Grok ignores
passive hook output. After a sync, `bun run doctor` reports the state of every installed host.
