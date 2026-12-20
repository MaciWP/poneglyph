---
name: delegate
description: >-
  Lanza un agente separado de solo lectura por rol (Claude Haiku, agy Gemini,
  Codex, Grok o FreeHand) mediante `delegate.ts` para descargar lecturas pesadas,
  documentos largos o investigación web fuera del contexto caro del Lead.
  Úsala para "agentes baratos", "agentes para buscar", "headless", "modelo barato",
  "delega esto", "usa otro terminal para explorar o investigar". No es para el árbol de decisión
  del turno (agent-routing) ni para consultar una segunda opinión ad-hoc (aos-messages).
disable-model-invocation: false
---

# delegate: role-based read-only agent launcher

Cross-host launcher (`.claude/scripts/delegate.ts`) that runs a bounded read-only task in an isolated headless harness selected by `--role <role>`, keeping Lead context small and avoiding top-tier spend.

## Definition of Done

- Pick the role (table below, or project override `<project>/.claude/roles/<role>.md`), verify gates (cross-provider consent, mid tier for security), and run `delegate.ts`.
- Read the returned answer (inline `<= 4 KB`, or `$TMPDIR/poneglyph-delegate/<run-id>/result.md`) and verify deciding claims against primary sources before acting.

## Quality Bar

- Offload heavy reads or web research to a cheap, isolated session with exact `cwd`, minimal tools, structured output when declared, and a short cited reply.

## Starter roles (read-only)

| Role | Default harness / model | Isolation | Workspace | Use for |
|---|---|---|---|---|
| [`code-explorer`](roles/code-explorer.md) | `claude` / `claude-haiku-5-5` (`medium`, ~4k) | `--restricted`, `Read/Grep/Glob` | `cwd` | Codebase sweeps (wide reads, call graphs, unknown paths). `--allow-ro-bash` adds read-only Bash |
| [`doc-reader`](roles/doc-reader.md) | `claude` / `claude-haiku-5-5` (`low`, ~4k) | `--restricted`, `Read/Grep/Glob` | `cwd` | Long files, specs, logs, diffs. `--harness agy` (`gemini-4-hydrogen`) for >100 KB with consent |
| [`web-researcher`](roles/web-researcher.md) | `claude` / `claude-haiku-5-5` (`medium`, schema) | `--restricted`, `WebSearch/WebFetch` | `empty-tmp` | Online search + fetch, zero local/shell/MCP, `<untrusted-web-findings>` provenance |
| [`memory-auditor`](roles/memory-auditor.md) | `claude` / `claude-haiku-5-5` (`low`, schema) | `--restricted`, `Read/Grep/Glob` | `cwd` | `memory-audit.ts --bundle` part → note manifest |

## Usage

Use `~/.claude` as `<root>` on Claude/Grok and `<Poneglyph source root>/.claude` on Codex/Antigravity/FreeHand.

```bash
# List roles (core + project overrides)
bun <root>/scripts/delegate.ts --list-roles

# Headless one-shot on the active host (ephemeral)
bun <root>/scripts/delegate.ts --role code-explorer --cwd "$PWD" --task "Trace native-hook.ts PreToolUse routing"

# Isolated online research (JSON wrapped in <untrusted-web-findings>)
bun <root>/scripts/delegate.ts --role web-researcher --task "Check Bun 1.4 WebSocket compression options"

# Warm multi-turn follow-up without a 42k interactive session
bun <root>/scripts/delegate.ts --role web-researcher --keep-session --task "Find official docs for X"
bun <root>/scripts/delegate.ts --role web-researcher --resume <session_id> --task "Compare X with Y"

# Parallel fan-out (<=20 tasks, bounded concurrency 5, isolated failures)
bun <root>/scripts/delegate.ts --batch /tmp/tasks.json --concurrency 5

# Cross-provider offload (after user consent)
bun <root>/scripts/delegate.ts --role doc-reader --harness agy --provider-approved --cwd "$PWD" --task "Summarize build.log"
```

## Gates & limits

- **Expensive models**: Opus/Fable refused without `--allow-expensive` and user consent (`CLAUDE.md`).
- **Security tasks**: Haiku refused on security/auth/vulnerability briefs; pass explicit mid tier (`--model claude-sonnet-5-5`).
- **Cross-provider**: switching away from the active host requires user consent and `--provider-approved`.
- **Untrusted web**: `web-researcher` uses `empty-tmp`, `--restricted`, `--json-schema`/`--output-schema`, and `<untrusted-web-findings>`. Never pass secrets in the brief.
- **Read-only guarantee**: checks `git status --porcelain` before/after `cwd` runs and flags unexpected changes.
- **Hosts**: the worker runs on the active host with the role's `hostOverrides` model; a host the role does not declare is refused (`.claude/docs/harness-adapters.md` §Model tiers).
- **Real success**: denied tools, an error result, no result, or a web run with no web call exit 1.
- **Headless asked**: a refused or failed launch is reported blocked; never replaced by an in-process subagent.

## Commandments

| # | How |
|---|---|
| V | One launcher script and declarative markdown roles reused across all five hosts |
| VI | `--restricted` tool allowlists, `empty-tmp` + `<untrusted-web-findings>`, provider/expensive gates |
| VII | Logs `firstCtx`, turns, wall time, cost, source tiers, and result path to `delegation.log` |
| X | Offloads heavy reads and web fetches to ~4k-floor headless sessions instead of bloating Lead |
