---
name: delegate
description: >-
  Lanza un agente separado por rol en otra sesión/terminal (Claude Haiku, agy Gemini,
  Codex, Grok o FreeHand) mediante `delegate.ts` para descargar lecturas pesadas,
  documentos largos, investigación web o ediciones acotadas fuera del contexto caro del Lead.
  Úsala para "delega esto", "lanza un agente barato", "descarga esta lectura",
  "usa otro terminal para explorar/leer/escribir". No es para el árbol de decisión
  del turno (agent-routing) ni para consultar una segunda opinión ad-hoc (aos-messages).
disable-model-invocation: false
---

# delegate: role-based separate-terminal agent launcher

One cross-host launcher (`.claude/scripts/delegate.ts`) that runs a bounded task in an isolated harness session selected by `--role <role>`, keeping the Lead's context small and avoiding top-tier model spend.

## Definition of Done

- Select the role profile that matches the task (`code-explorer`, `doc-reader`, `web-researcher`, `code-writer`, or a project override in `<project>/.claude/roles/<role>.md`), verify required gates (write opt-in, cross-provider consent, mid tier for security), and run `delegate.ts`.
- Read the returned answer (inline when `<= 4 KB`, or from the reported `$TMPDIR/poneglyph-delegate/<run-id>/result.md` path) and verify any deciding claim against primary files/sources before acting on it.

## Quality Bar

- Success means offloading heavy read/research/bounded work onto a cheap, isolated session with exact `cwd`, minimal tools, and a short cited result back to the Lead.
- Launching an expensive model without permission, passing secrets into web roles, skipping `--allow-write` gates, or leaving AOS tiles orphaned adds no value.

## Starter roles

| Role | Default harness / model | `readOnly` | Workspace | Use for |
|---|---|---|---|---|
| [`code-explorer`](roles/code-explorer.md) | `claude` / `claude-haiku-5-5` (`medium`, ~6.5k floor) | `true` | `cwd` | Codebase sweeps (≥3 files, call graphs, unknown paths). Add `--allow-ro-bash` for read-only shell inspection |
| [`doc-reader`](roles/doc-reader.md) | `claude` / `claude-haiku-5-5` (`low`, ~6.5k floor) | `true` | `cwd` | Long files, specs, logs, diffs, transcripts. Use `--harness agy` (`gemini-4-carbon-medium`) for >100 KB docs when user approves |
| `web-researcher` *(Plan 047)* | `claude` / `claude-haiku-5-5` (`medium`) | `true` | `empty-tmp` | Online search + fetch with zero local/shell/MCP surface |
| [`code-writer`](roles/code-writer.md) | `claude` / `claude-sonnet-5-5` (`medium`, ~22k, keeps hooks & repo rules) | `false` | `worktree` | Explicit opt-in bounded edits + scoped tests (P8; requires `--allow-write`) |

## Usage

Resolve `<root>` from `.claude/docs/harness-runtime.md` (`~/.claude` on Claude/Grok; Poneglyph source root on Codex/Antigravity/FreeHand).

```bash
# List available roles (core + project overrides)
bun <root>/scripts/delegate.ts --list-roles

# Headless one-shot (default: fastest & cheapest, works on all 5 hosts without AOS)
bun <root>/scripts/delegate.ts --role code-explorer --cwd "$PWD" --task "Trace how native-hook.ts routes PreToolUse"

# Read a long log/doc from a brief file
bun <root>/scripts/delegate.ts --role doc-reader --cwd "$PWD" --task-file /tmp/brief.md

# Cross-provider offload (after user consent per CLAUDE.md §Agents and skills)
bun <root>/scripts/delegate.ts --role doc-reader --harness agy --provider-approved --cwd "$PWD" --task "Summarize build.log errors"

# Live Agentic OS terminal (multi-turn or visible Deck tile)
bun <root>/scripts/delegate.ts --role code-explorer --via aos --cwd "$PWD" --task "Inspect auth middleware"

# Bounded code edit (explicit user opt-in only, P8)
bun <root>/scripts/delegate.ts --role code-writer --allow-write --worktree fix-parser --cwd "$PWD" --task-file /tmp/edit-brief.md
```

## Gates & limits

- **Expensive models**: Opus/Fable are refused unless `--allow-expensive` is passed with user consent (`CLAUDE.md §Agents and skills`).
- **Security tasks**: Haiku is refused on security/auth/vulnerability briefs; pass explicit mid tier (`--model claude-sonnet-5-5`).
- **Write roles**: require `--allow-write` and always keep `loadSettings: true` so `remote-git-gate` and repo rules stay active.
- **Cross-provider**: switching away from the active host requires user consent and `--provider-approved`.
- **Read-only guarantee**: `delegate.ts` checks `git status --porcelain` before and after `cwd` read-only runs and flags any unexpected change.

## Content Map

| Topic | File | Contents |
|---|---|---|
| Local code explorer role | `${CLAUDE_SKILL_DIR}/roles/code-explorer.md` | Read when configuring or overriding local read-only codebase exploration defaults |
| Document/log reader role | `${CLAUDE_SKILL_DIR}/roles/doc-reader.md` | Read when configuring or overriding long-document and log summarization defaults |
| Bounded code writer role | `${CLAUDE_SKILL_DIR}/roles/code-writer.md` | Read when running an explicit opt-in bounded write task with hooks and repo rules enabled |

## Commandments

| # | How |
|---|---|
| V | One launcher script and declarative markdown role profiles reused across all five hosts |
| VI | Hard tool allowlists, empty-tmp workspaces for untrusted input, write/provider/expensive gates |
| VII | Every run logs `firstCtx`, turns, wall time, cost, and result path to `delegation.log` |
| X | Offloads heavy reads to ~6.5k-floor cheap sessions (or separate quotas) instead of bloating Lead context |
