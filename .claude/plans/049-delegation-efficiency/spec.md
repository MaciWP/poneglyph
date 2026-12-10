---
id: "049-delegation-efficiency"
created: "2026-12-10"
revised: "2026-12-10"
mode: full
phase: 1
status: draft
---

# 049: Delegation efficiency — role-based separate-terminal launcher (Option D)

## Contract for sibling agents

*(For parallel session `researcher` / plan 047 and all future delegated roles. Agreed web role name: **`web-researcher`**.)*

- **Primary delegation mode**: **Option D — separate terminal/process agents** launched by a single cross-host launcher (`.claude/scripts/delegate.ts`, routed through the `delegate` skill at `.claude/skills/delegate/SKILL.md`). Each delegated run is a full, isolated harness session (Claude on Haiku/Sonnet, `agy` on Gemini 4 Carbon/Hydrogen, Codex, Grok Build, or FreeHand) selected by `--role <role>`.
  - **One-shot bounded tasks (default)**: headless CLI process (`claude -p`, `agy -p`, `codex exec`, `grok -p`, `freehand -p`) writing its answer to `$TMPDIR/poneglyph-delegate/<run-id>/result.md` and returning a compact summary + path to the Lead (measured: **6,480 start tokens, 5.1 s, $0.0020** on lean `claude -p` Haiku; **17,827 start tokens, 38.0 s, $0 Anthropic quota** on `agy -p` `gemini-4-carbon-medium`).
  - **Multi-turn / interactive / visible sessions (`--via aos`)**: live Agentic OS terminal (`aos create --harness <h> --location <loc> --model <m> --effort <e> --prompt-file <brief.md>`), returning via `aos message reply` + result file, with `--auto-close` (`aos stop && aos rm`) or `--keep-open` for follow-ups.
  - **In-process Claude subagents remain available as a secondary fast path** where appropriate: built-in `Explore` (local code sweeps; hardened by the `agent-hooks.ts` default-model fix below), built-in `web-fetch` (verified directly spawnable as `Agent(subagent_type: "web-fetch")`, 5.8k floor, known URLs only), and `critic` (pinned Opus fresh-context review). Plan 042's `.claude/agents/worker.md` is **skipped**.
- **Role profile path & discovery** (zero `sync-*.ts` changes needed across all 5 hosts):
  - **Core profiles**: `.claude/skills/delegate/roles/<role>.md`. Because `skills` is already synced by every host adapter (`.claude/scripts/sync-claude.ts:15-16`, `.claude/scripts/sync-codex.ts:51-55`, `.claude/scripts/lib/agents-md-host.ts:38-41`, and Grok `[compat.claude]`), every host receives all core role profiles automatically.
  - **Project-local override**: `<project>/.claude/roles/<role>.md` takes precedence over the core profile (same override order as `plans/templates`, `.claude/plans/README.md:88-92`).
- **Role profile format (`.claude/skills/delegate/roles/<role>.md`)** — parsed with `.claude/scripts/lib/skill-metadata.ts` (`frontmatter()`):

```yaml
---
name: web-researcher          # required: kebab-case 1-64 chars, MUST match filename stem
description: >-               # required: 1-1024 chars, English + quoted es-ES triggers if any
  Read-only online researcher (WebSearch + WebFetch only, no local/shell/MCP access).
harness: claude               # required default: claude | agy | codex | grok | freehand | auto
model: claude-haiku-5-5       # required default model ID/alias for default harness (never Opus/Fable)
effort: medium                # required: low | medium | high (never xhigh by default)
readOnly: true                # required boolean: true enforces post-run git-clean check + denies writes
loadSettings: false           # required boolean: false = lean mode (--setting-sources "" + --system-prompt on Claude)
                              #                   true  = keeps user/project CLAUDE.md + hooks (MANDATORY when readOnly: false)
tools:                        # required on Claude (empty [] forbidden); enforced via --tools + --strict-mcp-config
  - WebSearch
  - WebFetch
permissionMode: dontAsk       # required on Claude: dontAsk (for readOnly: true) | acceptEdits | auto
workspace: empty-tmp          # required: empty-tmp (untrusted input, e.g. web) | cwd (local read/write) | worktree
maxBudgetUsd: 0.25            # optional Claude cap (--max-budget-usd); defaults to 0.25 (readOnly) / 1.00 (write)
timeoutSec: 120               # optional hard wall-time cap; defaults to 120 (readOnly) / 300 (write)
transport: headless           # optional default: headless | aos (caller may override via --via)
hostOverrides:                # optional per-host model/effort map when caller passes --harness <other>
  agy: "gemini-4-carbon-medium:medium"
  codex: "default:medium"
  grok: "grok-4.6:medium"
  freehand: "default:medium"
---

<Role system prompt body in plain English: role boundary, security/untrusted-input rules,
tool budget, and strict output format. Sent as --system-prompt when loadSettings: false,
--append-system-prompt when loadSettings: true, or prepended to brief.md on hosts without
a system-prompt flag.>
```

- **Contract rules for `web-researcher` (Plan 047)**:
  1. Author `.claude/skills/delegate/roles/web-researcher.md` conforming to the schema above (`name: web-researcher`, `readOnly: true`, `loadSettings: false`, `workspace: empty-tmp`, `tools: [WebSearch, WebFetch]`, `permissionMode: dontAsk`, `model: claude-haiku-5-5`, `effort: medium`).
  2. On Claude headless, `delegate.ts` enforces hard platform isolation (`--tools "WebSearch,WebFetch" --strict-mcp-config --setting-sources "" --permission-mode dontAsk --system-prompt <body_file>`) inside a fresh empty `$TMPDIR` directory — zero `Bash`, zero `Read`/`Edit`/`Write`, zero MCP connectors, ~6–7k startup tokens.
  3. On non-Claude harnesses (`agy`, `codex`, `grok`, `freehand`), `delegate.ts` passes `hostOverrides.<harness>`, spawns in the empty `$TMPDIR` directory (`-C $TMPDIR` on Codex), and prepends the role body (including untrusted-input & SSRF hygiene rules) to `brief.md`. If Plan 047 also ships an in-process `.claude/agents/web-researcher.md` mirror on Claude Code, both share `name: web-researcher` and the same output sections (`## Answer`, `## Sources`, `## Counter-evidence`, `## Gaps / Flags`).
  4. `delegate.ts` writes per-run telemetry (`role`, `harness`, `model`, `firstCtx`, `wallMs`, `costUsd`, `exitCode`) to `$TMPDIR/poneglyph-delegate/<run-id>/meta.json` and appends one log line to `<project>/.claude/learned/delegation.log` (via `learnedLog()`, `.claude/hooks/lib/paths.ts`).
  5. **Shared-file ownership boundary**: Plan 047 (`researcher`) owns `CLAUDE.md:57` (web-work clause) and the web-routing rows (`web-researcher`, `web-fetch`, pure-web anti-pattern) in `.claude/skills/agent-routing/**`. Plan 049 does **not** patch them.
- **Telemetry row contract (`delegation-report.ts`)**:
  - `delegation-report.ts` (Phase 1: `.claude/plans/049-delegation-efficiency/delegation-report.ts`; Phase 2: `.claude/scripts/delegation-report.ts`) accepts pluggable sibling-plan row definitions via the exported `DelegationRowDef` interface (`{ id, owner, label, compute(ctx: DelegationContext): string }`) and `--rows <module.ts>`, so sibling plans do not create separate report scripts.
  - **Plan 047 (`047-web-researcher`) rows built into `WEB_RESEARCHER_ROWS`**:
    1. `web-isolation-rate`: pure-web security isolation rate (`(web-researcher + web-fetch) / total pure-web runs`).
    2. `web-researcher-purity`: `web-researcher` tool-purity violations (any tool outside `WebSearch`, `WebFetch`).
    3. `web-researcher-toolsearch`: `ToolSearch` hits inside `web-researcher` and across all pure-web runs.
    4. `lead-web-bleed`: Lead main-session direct `WebSearch` / `WebFetch` calls, including `>=10 KB` raw-markdown fetches.

---

## 1. Goal, purpose and Definition of Done

- **Goal**: Give the Lead AI one cheap, low-friction, cross-host launcher (Option D) to offload heavy reading, web research, document parsing, and bounded coding onto separate terminal/process sessions running small, fast models (Claude Haiku, `agy` Gemini 4 Carbon/Hydrogen, Codex, Grok, FreeHand) — saving Lead context and expensive-model quota without losing quality, while hardening the existing in-process `Explore` path against silent Opus inheritance.
- **Purpose**:
  - **Who uses it**: The Lead AI session on any of Poneglyph's five hosts (and the user inspecting delegation spend via `bun run delegation`).
  - **What it solves**:
    1. **High cost & bloat of in-process `general-purpose` and full interactive sessions**: Measured today (2026-12-10), `general-purpose` starts at **30–31k tokens** (49k on Claude Desktop) and compacts in **36–37% of runs**; full interactive Claude sessions start at **51.0k p50**. A lean headless `claude -p` Haiku launch measured today starts at **6,480 tokens**, finishes in **5.1 s**, costs **$0.0020**, and scores 3/3 exact `file:line` citations — **half of `Explore`'s 12.8k floor** and **7.9× smaller than an interactive session**.
    2. **Cross-host & cross-quota offload**: Antigravity and FreeHand have no installed Poneglyph subagents (`.claude/docs/harness-adapters.md:115-116,250-251`), and Claude Leads cannot offload work to Gemini/Codex/Grok quotas via the in-process `Agent` tool. A measured `agy -p` (`gemini-4-carbon-medium`) launch scored 3/3 exact `file:line` at **17,827 start tokens** and **0 Anthropic quota**.
    3. **Security & routing leaks in `Explore`**: Local 30-day transcripts prove `Explore|haiku` carries both **`Bash` (244/400 = 61%)** and **MCP tools (17/400 = 4.3%)**, making it unsafe for untrusted web research (62 CLI `general-purpose|haiku` web runs + 123 `Explore|haiku` web runs in 30d), and omitting `model` on `Explore` silently runs Opus (7 runs in 30d, 63 msgs >100k) because `Explore` ignores `CLAUDE_CODE_SUBAGENT_MODEL` (`.claude/hooks/lib/haiku-budget.ts:35`).
    4. **No reproducible delegation telemetry**: No script currently separates read-only vs state-changing Bash runs, startup floors, or `delegate.ts` runs.
- **Definition of Done**:
  1. Launcher core built: `.claude/scripts/lib/delegate-roles.ts` + `.claude/scripts/delegate.ts` + `.claude/skills/delegate/SKILL.md` + starter role profiles (`code-explorer.md`, `doc-reader.md`, `code-writer.md`) supporting both headless (no AOS) and `--via aos` (Agentic OS) transports across all 5 hosts, reusing `EXPENSIVE_MODEL_RE` (`.claude/hooks/lib/headless-models.ts:6`).
  2. Contract for sibling role `web-researcher` (Plan 047) documented and validated by the role parser.
  3. `.claude/scripts/delegation-report.ts` promoted from `.claude/plans/049-delegation-efficiency/delegation-report.ts` into `.claude/scripts/` with unit tests, splitting `bash-ro` vs `bash-write`, supporting pluggable sibling `DelegationRowDef` rows (including Plan 047's 4 `web-researcher` rows), and reading subagent transcripts + `haiku-brake.log` + `delegation.log`.
  4. `.claude/hooks/router/agent-hooks.ts` defaults omitted `model` on non-security `Explore` calls to `CLAUDE_CODE_SUBAGENT_MODEL`, computes `modelNudge` from the **updated input** (main:251 / worktree:230) so the nudge is gone when defaulted, and preserves the warning (no silent Haiku) on security sweeps.
  5. Plan 042 `.claude/agents/worker.md` explicitly **not built** (skipped).
  6. Shared-file patches (§5) delivered as exact unified diffs against the main checkout; `bun test <touched test paths>` and `bun run check:config` pass cleanly.

---

## 2. Reuse map and 4-option comparison

### What already exists (reuse first)

| Component | Path | What it already does & how this plan reuses it |
|---|---|---|
| Headless model guard & tiers | `.claude/hooks/lib/headless-models.ts:6-9`, `.claude/scripts/lib/headless.ts:1-54`, `.claude/hooks/headless-model-gate.ts:36-67` | Owns `EXPENSIVE_MODEL_RE = /fable\|opus/i`, `CHEAP_TIER = "claude-haiku-5-5"`, `MID_TIER = "claude-sonnet-5-5"`. `delegate.ts` imports `EXPENSIVE_MODEL_RE` and refuses Opus/Fable unless `--allow-expensive` is explicitly passed |
| Frontmatter parser | `.claude/scripts/lib/skill-metadata.ts` (used by `check-config.ts:158` and `agents-md-host.ts:9`) | Parses YAML frontmatter + Markdown body with zero extra deps. Reused by `delegate-roles.ts` to parse `.claude/skills/delegate/roles/<role>.md` |
| Shared skill & script sync | `.claude/scripts/sync-claude.ts:15-28`, `.claude/scripts/sync-codex.ts:12-16,51-55`, `.claude/scripts/lib/agents-md-host.ts:38-41`, `.claude/docs/harness-runtime.md:7-12` | `skills` and `scripts` are already synced to Claude and discovered/linked on Codex, Grok, agy, FreeHand. Placing role profiles in `.claude/skills/delegate/roles/` distributes them to all 5 hosts with **zero `sync-*.ts` edits** |
| Agentic OS CLI & skill | `.claude/skills/aos-messages/SKILL.md:49-89`, `.claude/skills/aos-messages/references/consult.md:15-28,60-83` | `aos create`, `aos message send`/`reply`, `aos stop`, `aos rm`, `aos self`, post-run `git status` check. Reused directly by `delegate.ts --via aos` |
| Built-in `Explore` & `web-fetch` | Claude Code built-ins (verified in parent transcripts `032eecf2-...jsonl` & `f29154b1-...jsonl`: `Agent(subagent_type: "web-fetch")` is directly spawnable) | `Explore` (12.4k p50, carries `Read`, `Grep`, `Glob`, `Bash` [61% of runs], and **MCP tools** [4.3% of runs]; no `Edit`/`Write`). `web-fetch` (5.8k p50, `WebFetch` only, 0 `WebSearch`). Keep `Explore` for quick local code sweeps (never web); keep `web-fetch` for single known URLs |
| Subagent budget & Read brake | `.claude/hooks/lib/haiku-budget.ts:14-64`, `.claude/hooks/haiku-context-brake.ts:153-176`, `.claude/hooks/router/agent-hooks.ts:68-76,239-255` | `BUDGET_LINE`, `SONNET_BUDGET_LINE`, `modelNudge`, `haiku-context-brake.ts` (161 all-time hits), `CLAUDE_CODE_SUBAGENT_MODEL: "haiku"` (`.claude/settings.global.json:15`). Extended only for `defaultExploreModel()` |
| Transcript & log helpers | `.claude/scripts/usage-profile.ts:70-73,142-156`, `.claude/scripts/critic-report.ts:112-196`, `.claude/hooks/lib/paths.ts` (`claudeConfigDir`, `learnedLog`) | Reused by `delegation-report.ts` and `delegate.ts` (`learnedLog(cwd, "delegation.log")`) |
| Persistent lessons ledger | `.claude/skills/lessons-learned/SKILL.md:1-45` | Human-curated cross-project incident ledger with explicit admission rule, already read by `critic.md:49` and on review/capture (replaces Harness²'s `EXPERIENCE.md`) |
| Claude Code mods (`plugins/*`) | `plugins/log-pose/hooks/core.ts:289`, `plugins/robin/README.md:20`, `plugins/workboard/hooks/register.ts:393`, `plugins/hud/README.md:127` | Mods exist only in Claude Code and skip subagent turns (`agentId`). Launching external processes via `delegate.ts` works on all 5 hosts without adding a mod. **Do not build a mod** |

### Four-option comparison (measured 2026-12-10)

| Criterion | A. Built-in `Explore` (hardened) | B. Plan 042 `worker` agent (**SKIPPED**) | C. Harness²-style optimization loop | D. Separate terminal/process launcher (**MAIN DESIGN**) |
|---|---|---|---|---|
| **Startup tokens** | `Explore\|haiku`: **12,764 p50 / 17,136 p90** (14d, n = 167; 30d: 12,369 / 14,329, n = 400). `Explore\|sonnet`: **12,044 p50** (30d, n = 40). `web-fetch`: **5,815 p50** (14d, n = 16) | Headless probe: **9,387** vs `general-purpose` 14,951 (`042/spec.md:14`). Interactive: **~10–22k** `[unverified]` vs `general-purpose` 30.0k CLI | Same runtime floor as target agent **plus** ~15–30M tuning tokens/cycle (15 cases × 2 trials × 5 rounds + analyzer) `[unverified]` | **Measured today (same 3-file task)**: lean `claude -p` Haiku (`--system-prompt` + `--setting-sources ""`): **6,480** (5.1 s, **$0.0020**); default `claude -p` Haiku (`--append-system-prompt`, keeps hooks/CLAUDE.md): **22,170** (7.9 s, **$0.0055**); `agy -p` `gemini-4-carbon-medium`: **17,827** (38.0 s, **$0 Anthropic quota**); full interactive/AOS Claude session: **50,990 p50** (14d, n = 143) |
| **Quality risk** | **Low** for local code sweeps (score 83, `04-agent-selection.md:21`). **Unsafe for untrusted web** because `Explore` carries `Bash` (61%) and MCP (4.3%). Omitted `model` silently runs Opus (7 runs in 30d) | **Medium**: `omitClaudeMd: true` drops repo rules on edits; keeping `CLAUDE.md` risks missing Plan 042's ≤50% floor gate | **High**: task bench is explicitly parked; LLM judges banned (`evals/README.md:15`, ~80% FP); overfits synthetic probes | **Low** when role sets explicit `cwd`, hard `--tools` allowlist + `--strict-mcp-config`, and keeps `loadSettings: true` on write roles (3/3 exact `file:line` on both lean `claude -p` and `agy -p`). Risk: forgetting `cwd` read wrong worktree in Probe 1 → enforced in launcher |
| **Persistent lessons / tuning** | Manual prompt/doc tweaks measured via `delegation-report.ts` | Static markdown file | Automated `EXPERIENCE.md` experience library (Google Research / Northwestern Harness²: Propose→Probe→Compose). **Redundant with `.claude/skills/lessons-learned/SKILL.md:1-45`**, which already maintains Poneglyph's cross-project incident-backed lessons ledger without synthetic-eval drift | Role profiles (`.claude/skills/delegate/roles/*.md`) refined manually from `delegation-report.ts` + `lessons-learned` (same zero-cost cadence as `critic-trend.ts`) |
| **Maintenance cost** | **Zero** (built-in) + ~20 LOC in `agent-hooks.ts` | Low (1 agent file + sync + Grok toggle), **unjustified** vs Option D `code-writer` role | **High** (bench, graders, proposer/probe loop, re-tuning per model release) | **Low-medium**: 1 launcher script (`delegate.ts` + `delegate-roles.ts`), 1 skill (`delegate`), role `.md` files (auto-synced to all 5 hosts); **zero `sync-*.ts` edits** |
| **Host support** | Claude Code native only (Grok native subagents `[unverified]`; Codex custom TOML; agy/FreeHand absent) | Claude Code native; Codex requires `.toml`; agy/FreeHand absent | Per-host tuning multiplies cost × 5 | **All 5 hosts** (headless CLI on all 5; AOS live terminals on Claude/Codex/Grok/agy) |
| **Evidence** | Measured 2026-12-10 (`.claude/plans/049-delegation-efficiency/delegation-report.ts`) | 30d CLI edit demand = 55 Haiku + 7 Sonnet (1 Haiku edit in 14d); **skipped per user direction** | Harness² paper + `evals/README.md:15` + `lessons-learned/SKILL.md:1-45` | Measured 2026-12-10: 3 live probes (`claude -p` append, `claude -p` lean, `agy -p`) + 143 main sessions + CLI `--help` on all 5 hosts + `aos create --help` |

### What NOT to build (plain statement)

- **Skip Plan 042 `.claude/agents/worker.md`**: bounded code writes are served inline by default (P8) or via Option D's `code-writer` role when explicitly opted in.
- **Do not build a Harness² automated tuning loop or parked task bench**: use `delegation-report.ts` (real transcript + `delegation.log` telemetry at $0) and `.claude/skills/lessons-learned/SKILL.md` instead.
- **Do not build a new Claude Code mod under `plugins/`**: a Bun CLI + skill works across all 5 hosts and needs zero mod-API maintenance.

---

## 3. Host table

| Host | Option D headless (`delegate.ts`) | Option D live terminal (`--via aos`) | In-process subagents | What our recommendation becomes on this host | Proving files / probes |
|---|---|---|---|---|---|
| **Claude Code** | **native** (`claude -p --model <m> --effort <e> --tools <list> --strict-mcp-config [--setting-sources "" --system-prompt \| --append-system-prompt] --permission-mode <mode> --max-budget-usd <n> --output-format stream-json --verbose --no-session-persistence`, explicit `cwd`) | **native** (`aos create --harness claude --location <id> --model <m> --effort <e> --prompt-file <brief.md>`) | **native** (`Explore` hardened by `agent-hooks.ts` default-model fix; `web-fetch` for single known URL; `critic` for review) | Primary: `delegate.ts --role <role>` (headless lean **6.5k floor, 5.1 s** for `web-researcher`, `code-explorer`, `doc-reader`; full settings + worktree for `code-writer`; `--via aos` for multi-turn/visible work). Secondary: hardened `Explore` for quick local sweeps, `web-fetch` for single URLs | Measured 2026-12-10 (`probe-claude-lean.jsonl`, `probe-claude.jsonl`); `claude --help`; `.claude/settings.global.json:15,123-141`; `.claude/hooks/router/agent-hooks.ts:239-255` |
| **Codex** | **native** (`codex exec [-m <model>] -c model_reasoning_effort=<e> - < brief.md`, explicit `cwd`; role instructions prepended to `brief.md`) | **native** (`aos create --harness codex --location <id> [--model <m>] --effort <e> --prompt-file <brief.md>`) | **fallback** (`.codex/agents/*.toml` exists, none synced by Poneglyph; baseline model unless `-m` named) | Run `bun <root>/.claude/scripts/delegate.ts --role <role>` via shell tool; defaults to `codex` (baseline model unless `--model` named) or user-approved `--harness claude\|agy` for cheap offload | `codex --help`; `codex exec --help`; `.claude/docs/harness-adapters.md:246-247`; `.claude/scripts/sync-codex.ts:34-72`; `.claude/docs/harness-runtime.md:7-12` |
| **Grok Build** | **native** (`grok --model <m> --effort <e> --disallowed-tools <list> --max-turns <n> -p "$(cat brief.md)"`, explicit `cwd`; single-model host makes tier selection N/A) | **native** (`aos create --harness grok --location <id> --effort <e> --prompt-file <brief.md>`) | **native** (`.grok/agents/*.md`, Claude hooks off, single-model) | Run `delegate.ts --role <role>`; uses `grok` (or user-approved `--harness claude\|agy` when offloading off Grok's single model). Live `grok -p` startup floor `[unverified — grok models reports not authenticated on this machine]` | `grok --help`; `grok models`; `.claude/docs/harness-adapters.md:78-82,248-249`; `.claude/scripts/lib/host-config.ts:91-99` |
| **Antigravity (`agy`)** | **native** (`agy --model <m> --effort <e> --output-format stream-json --disable-slash-commands -p="$(cat brief.md)"`, explicit `cwd`; **measured 17.8k start, 38 s, 3/3 exact, $0 Anthropic quota**) | **native** (`aos create --harness agy --location <id> --model <m> --effort <e> --prompt-file <brief.md>`) | **absent** (Poneglyph installs no subagents; session model is the only tier) | **Primary mechanism for delegation & tier switching**: `delegate.ts --role <role>` launches cheap `agy` (`gemini-4-carbon-medium` / `gemini-4-hydrogen-medium`) or user-approved `--harness claude` (`claude-haiku-5-5`, 5.1 s) | Measured 2026-12-10 (`probe-agy.jsonl`); `agy --help`; `agy models`; `.claude/docs/harness-adapters.md:115-116,250-251`; `.claude/scripts/lib/agents-md-host.ts:38-60` |
| **FreeHand** | **native** (`freehand [--model <m>] --effort <e> -p "$(cat brief.md)"`, explicit `cwd`; live floor `[unverified — no credentials configured]`) | **absent** (`aos create` does not list `freehand`; verified via `aos-messages/references/consult.md:20`) | **absent** (no subagent tool, no `--agent` flag) | **Primary mechanism for delegation & tier switching**: `delegate.ts --role <role>` headless via `freehand -p` (or user-approved `--harness claude\|agy`) | `freehand --help`; `.claude/docs/harness-adapters.md:115-116,250-251`; `.claude/scripts/lib/agents-md-host.ts:116-143` |

---

## 4. Design (files to create or change, in build order)

### Launcher core architecture

```text
Lead AI (any of the 5 hosts)
  │  1. Reads Skill(delegate) (name-only in catalog; loaded when offloading)
  │  2. Runs one Bash call:
  │     bun <poneglyph>/.claude/scripts/delegate.ts --role <role> --task-file <brief> [flags]
  ▼
delegate.ts
  ├─ Resolves role profile: <cwd>/.claude/roles/<role>.md → <poneglyph>/.claude/skills/delegate/roles/<role>.md
  ├─ Enforces guards:
  │    • Expensive-model check (EXPENSIVE_MODEL_RE from hooks/lib/headless-models.ts) → blocks Opus/Fable w/o --allow-expensive
  │    • Write gate: readOnly: false requires explicit --allow-write (honors P8 inline-first) + forces loadSettings: true
  │    • Provider gate: warns/requires --provider-approved when --harness differs from caller's active host (CLAUDE.md §Agents and skills)
  ├─ Writes $TMPDIR/poneglyph-delegate/<run-id>/brief.md (task + cwd + DoD + plain-English reply contract)
  ├─ Dispatches by transport:
  │    ├─ headless (default): spawns host CLI with explicit `cwd`, role tools/model/effort/budget/timeout
  │    │    • Parses stream-json (claude / agy) for exact firstCtx, turns, wallMs, costUsd, final text
  │    │    • Captures stdout (codex / grok / freehand)
  │    └─ aos (--via aos, when AOS reachable):
  │         • Resolves --location from `aos self` (or --location flag)
  │         • Runs `aos create --harness <h> --location <loc> --model <m> --effort <e> --prompt-file brief.md`
  │         • Waits for reply (or returns session id immediately with --async / --keep-open)
  │         • Runs `aos stop <id> && aos rm <id>` on --auto-close (default for one-shot)
  ├─ Post-run checks:
  │    • If readOnly: true and cwd is a git repo: compares `git status --porcelain` before/after; flags dirty delta loudly
  │    • Writes result.md + meta.json under $TMPDIR/poneglyph-delegate/<run-id>/
  │    • Appends 1 structured line to learnedLog(cwd, "delegation.log")
  └─ Prints compact stdout to Lead:
       • Header line: `[delegate] role=<r> harness=<h> model=<m> firstCtx=<n> wall=<s>s cost=$<c> result=<path>`
       • Inline body if result.md ≤ 4,096 bytes; otherwise first 40 lines + `Read <path> for full output`
```

### Per-role defaults (starter profiles)

| Role | Owner | Default harness / model / effort | `readOnly` | `loadSettings` | Claude `tools` / `permissionMode` | Budget / timeout | `agy` override (`--harness agy`) | When to use |
|---|---|---|---|---|---|---|---|---|
| `web-researcher` | **Plan 047** (`researcher`) | `claude` / `claude-haiku-5-5` / `medium` | `true` | `false` (lean ~6–7k) | `WebSearch, WebFetch` / `dontAsk` | `$0.25` / `120s` | `gemini-4-carbon-medium:medium` | Web search, official docs, multi-page online lookup (zero local/shell/MCP exposure) |
| `code-explorer` | **Plan 049** (this plan) | `claude` / `claude-haiku-5-5` / `medium` | `true` | `false` (measured **6.5k**) | `Read, Grep, Glob` (+ `Bash` only with `--allow-ro-bash`) / `dontAsk` | `$0.25` / `120s` | `gemini-4-carbon-medium:medium` | Heavy codebase sweeps (≥3 files, unknown locations, call-graph tracing) off Lead context |
| `doc-reader` | **Plan 049** (this plan) | `claude` / `claude-haiku-5-5` / `low` | `true` | `false` (lean ~6.5k) | `Read, Grep, Glob` / `dontAsk` | `$0.25` / `120s` | `gemini-4-carbon-medium:medium` (recommended for >100 KB docs/logs) | Long files, specs, logs, transcripts, PDFs, diff dumps |
| `code-writer` | **Plan 049** (this plan) | `claude` / `claude-sonnet-5-5` / `medium` | `false` | **`true`** (keeps `CLAUDE.md`, rules & `remote-git-gate`, ~22k) | `Read, Edit, Write, Grep, Glob, Bash` / `acceptEdits` | `$1.00` / `300s` | `gemini-4-neon-medium:medium` | Explicit opt-in bounded edits + test runs (P8; supports `--worktree` or `--via aos`) |

*Note on `code-explorer` with security tasks*: `delegate.ts` refuses to default a security-flagged brief (`--security` or security keywords) to Haiku — it requires explicit `--model claude-sonnet-5-5` (or another mid-tier model) so Haiku neither refuses (`cyber`) nor under-reasons.

### Build order (files owned by this branch)

1. **`.claude/scripts/lib/delegate-roles.ts`** *(new)*
   - Parses and validates `.claude/skills/delegate/roles/<role>.md` (and `<cwd>/.claude/roles/<role>.md` overrides) using `frontmatter()` from `.claude/scripts/lib/skill-metadata.ts`.
   - Enforces schema invariants: kebab `name === stem`, valid `harness`, non-empty `tools` for Claude, `readOnly: false` requires `loadSettings: true`, rejects `EXPENSIVE_MODEL_RE` defaults in profiles (never Opus/Fable by default).
   - Pure argv builders per host (`buildClaudeArgs`, `buildAgyArgs`, `buildCodexArgs`, `buildGrokArgs`, `buildFreehandArgs`, `buildAosCreateArgs`), stream-json usage parsers (`parseClaudeStream`, `parseAgyStream`), and `isSecurityPrompt()` detector.
2. **`.claude/scripts/delegate.ts`** *(new)*
   - CLI entrypoint: `--role <name>` (required), `--task "<text>"` or `--task-file <path>` (or stdin), `--cwd <path>` (defaults to `process.cwd()`), `--harness <h>`, `--model <m>`, `--effort <e>`, `--via <headless|aos>`, `--worktree [name]`, `--allow-write`, `--allow-expensive`, `--provider-approved`, `--keep-open`, `--dry-run`, `--list-roles`, `--json`.
   - `--dry-run` prints the exact resolved command, role config, and brief path without spawning anything (makes testing and auditing trivial).
   - Enforces before/after `git status --porcelain` invariant on `readOnly: true` runs; writes `$TMPDIR/poneglyph-delegate/<run-id>/{brief.md,result.md,meta.json}`; appends 1 line to `learnedLog(cwd, "delegation.log")`.
3. **`.claude/skills/delegate/SKILL.md` + `.claude/skills/delegate/roles/{code-explorer,doc-reader,code-writer}.md`** *(new)*
   - `SKILL.md` conforms to `check-config.ts:155-196` (`name: delegate`, `## Definition of Done`, `## Quality Bar`, concise role table, one-line invocation examples for headless & `--via aos`, security/provider/write gates).
   - Three starter role profiles following the exact contract in `## Contract for sibling agents`.
4. **`.claude/scripts/delegation-report.ts`** *(promoted from `.claude/plans/049-delegation-efficiency/delegation-report.ts`)*
   - Reuses `collectTranscripts` and `percentile` from `.claude/scripts/usage-profile.ts:70-73,142-156` and `claudeConfigDir` / `learnedLog` from `.claude/hooks/lib/paths.ts`.
   - Splits `general-purpose` CLI runs cleanly into `edit`, `bash-write`, `mcp`, `web`, `bash-ro`, `local-ro` (with sum verification); reports `Explore` `hasBash`/`hasMcp`/`hasWeb`, `Explore|opus` omitted-model runs, `haiku-brake.log` counts, `delegation.log` (`delegate.ts` runs by role/harness/model, `firstCtx`, `wallMs`, `costUsd`), AND pluggable sibling-plan `DelegationRowDef` rows (`--rows <module.ts>`, with Plan 047's 4 `WEB_RESEARCHER_ROWS` built in).
5. **`.claude/hooks/router/agent-hooks.ts` + `.claude/hooks/__tests__/agent-hooks.test.ts`** *(in-process `Explore` hardening; note main checkout currently has uncommitted edits to both files — coordinate rebase with lead)*
   - Add exported `defaultExploreModel(input, envModel)` + `isSecuritySweep(prompt)`:
     - When `input.subagent_type === "Explore"` and `typeof input.model !== "string"` and `envModel` is a non-empty non-`"inherit"` string (`CLAUDE_CODE_SUBAGENT_MODEL`):
       - If `isSecuritySweep(prompt)` is **true**: return `{ input: null, note: "Security Explore call omitted `model`: not downgraded to Haiku. Pass explicit mid tier (`model: \"sonnet\"`) on security sweeps." }` (leaves `model` untouched so security sweeps never silently run Haiku, and keeps the warning!).
       - Otherwise: return `{ input: { ...input, model: envModel }, note: null }` so `Explore` gets `model: "haiku"` AND `withBudget()` attaches `BUDGET_LINE`.
   - **Critical bugfix from critic (main `agent-hooks.ts:251` / worktree `:230`)**: compute `modelNudge` from the **updated input** (`const effective = updatedInput ?? changed ?? payload.tool_input; modelNudge(effective, cwd)`), NOT raw `payload.tool_input`, so when `defaultExploreModel` fills `model: "haiku"`, `modelNudge` returns `null` (the stale "ran on your own model" nudge is **gone**!).
   - **Why a hook beats the two alternatives**:
     - *vs a project/user agent file named `Explore`*: shadowing Claude Code's built-in `Explore` loses Anthropic's maintained built-in prompt and runtime updates, risks colliding with built-in tool/agent semantics (`t03-agent.md`), and statically pins one model in frontmatter instead of filling only omitted `model` while letting explicit `sonnet` (security) calls pass through.
     - *vs `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1`*: Claude Code v2.1.257+ `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1` overrides **every** subagent, teammate, and workflow agent to `CLAUDE_CODE_SUBAGENT_MODEL` (`haiku`), ignoring frontmatter and call-time `model`. That breaks `critic` (pinned `claude-opus-5-5`, enforced by `critic-gate.ts` / `CRITIC_MODEL_RE`), breaks `Plan`, and forces explicit `sonnet` security sweeps onto Haiku (where Haiku triggers `cyber` refusals, `03-complexity-routing.md:134`). A targeted `PreToolUse(Agent)` hook fixes *only* omitted-model non-security `Explore` calls.
6. **Tests** (see §7):
   - `.claude/scripts/__tests__/delegate.test.ts` *(new)*
   - `.claude/scripts/__tests__/delegation-report.test.ts` *(new)*
   - `.claude/hooks/__tests__/agent-hooks.test.ts` *(updated)*
7. **Shared-file patches (§5)** *(applied by the lead)*.

---

## 5. Shared-file patches

**Shared files requiring NO patch (or owned by sibling Plan 047)**:
- `CLAUDE.md` (not patched here: preserves the 0% always-loaded budget ratchet in `.claude/scripts/lib/budget-snapshot.json:1-5`, and `CLAUDE.md:57` web-work line is **owned by Plan 047 `researcher`**).
- Web-routing rows in `.claude/skills/agent-routing/SKILL.md` and `.claude/skills/agent-routing/references/04-agent-selection.md` (`web-researcher`, `web-fetch`, pure-web anti-pattern): **owned by Plan 047 (`researcher`)** — deliberately untouched in Patches 2–3 below so the lead can merge both plans with zero overlap.
- `AGENTS.md` (repo addendum only).
- `.claude/docs/harness-adapters.md` (host model tiers and agy/FreeHand subagent absence are already accurate; `delegate` lives in the shared skill catalog).
- `.claude/scripts/sync-claude.ts`, `sync-codex.ts`, `sync-grok.ts`, `sync-agy.ts`, `sync-freehand.ts`, `.claude/scripts/lib/hosts.ts`, `.claude/scripts/lib/native-hooks.ts` (**zero sync changes**: `skills` and `scripts` are already synced to all 5 hosts!).
- Lock files (zero new dependencies).

### Patch 1: `.claude/settings.global.json` (against main checkout — keep `delegate` name-only in skill listing)

```diff
--- a/.claude/settings.global.json
+++ b/.claude/settings.global.json
@@ -334,6 +334,7 @@
     "changes-explain": "name-only",
     "changes-verify": "name-only",
     "compare-and-decide": "name-only",
+    "delegate": "name-only",
     "deep-research": "name-only",
     "dev-workflow": "name-only",
     "diagrams-interactive": "name-only",
```

### Patch 2: `.claude/skills/agent-routing/SKILL.md` (against main checkout — non-web scope only; web clause owned by Plan 047)

```diff
--- a/.claude/skills/agent-routing/SKILL.md
+++ b/.claude/skills/agent-routing/SKILL.md
@@ -88,7 +88,7 @@
 |---|---|---|
 | **P1** | 1 agente integrado vale si aísla **contexto grande** | Lectura pesada (barrido amplio, logs largos, web) → 1 agente integrado con modelo barato explícito; el Lead conserva su contexto (`/clear` perdería la conversación). También el **fresh-context reviewer** de `flow` (review phase). 1–2 ficheros conocidos o un grep rápido → inline. |
 | **P2** | El motivo es el **volumen** de lectura | Para leer, lo que decide es cuánto contexto ahorra al Lead, no el número de unidades. Escritura: P8. |
-| **P3** | Lectura: regla de **volumen** | ≥3 ficheros, ubicación desconocida, logs o web → `Explore` con el tier barato, uno por zona, mismo mensaje. Lo que no escribe va a `Explore`, no a `general-purpose` (un tercio del contexto). ≥4 solo rige escritura (P8) y paneles (P4). |
+| **P3** | Lectura: regla de **volumen** | ≥3 ficheros, ubicación desconocida o logs → `Skill(delegate)` (`code-explorer` / `doc-reader`, sesión separada ~6,5k tokens) o `Explore` local con modelo explícito (**nunca** omitas `model` en barridos de seguridad: pasa el tier medio explícitamente). Lo que no cambia estado ni necesita MCP no va a `general-purpose`. ≥4 solo rige escritura (P8) y paneles (P4). |
 | **P4** | research sí, code-review NO se delega en panel | Research delegada → agentes `Explore`/`general-purpose` en paralelo, uno por zona. Code review = checks mecánicos + **1 fresh-context reviewer**; panel ≥4 SOLO para decisiones (`compare-and-decide` (heavy tier)). |
 | **P5** | Core en CLAUDE.md, detalle aquí | El núcleo operacional vive always-loaded en CLAUDE.md; este árbol es la referencia expandida. El resto enlaza aquí para el detalle, no redefine umbrales. |
 | **P6** | Fix = borrado + enlazar | Sin maquinaria de enforcement; los patrones de orquestación se **enlazan**, no se copian. |
```

### Patch 3: `.claude/skills/agent-routing/references/04-agent-selection.md` (against main checkout — non-web rows only; web rows owned by Plan 047)

```diff
--- a/.claude/skills/agent-routing/references/04-agent-selection.md
+++ b/.claude/skills/agent-routing/references/04-agent-selection.md
@@ -45,7 +45,8 @@
 | Fresh-context review (plan, feature, design doubt) | `critic` (`dev-workflow` `references/03-critic-loop.md`) | none passed: the agent file pins it |
 | Other adversarial check | `general-purpose` | explicit: top tier for a verify/judge (`CLAUDE_CODE_SUBAGENT_MODEL` would silently give it the cheap tier) |
 | Read-only sweep over the session's own thread | `subagent_type: "fork"` (inherits conversation + prompt cache) | parent's model, override ignored |
-| Read-only codebase exploration, thread not needed | `Explore` | explicit cheapest tier (locate, inventory, summarise, web); mid tier only for security work |
+| Separate-session delegation (any host, lowest floor / cross-quota) | `Skill(delegate)` (`--role code-explorer \| doc-reader \| code-writer` and registered roles) | role default (`claude-haiku-5-5` ~6.5k / `agy` Gemini 4 Carbon); mid tier for security/writes |
+| Local codebase sweep (in-process Claude, thread not needed) | `Explore` (~12.5k floor; includes `Bash` and MCP) | explicit cheapest tier; **security sweeps must pass explicit mid tier (`sonnet`) and never omit `model`** |
 | Quick read-only question | `Explore` | explicit cheapest tier, `effort: "medium"` (`03-complexity-routing.md` §Model Routing) |
 
 All three run in the background by default, the result arrives as a task notification; never predict it. All three are built-in agents: no approval needed (CLAUDE.md §Agents and skills).
```

### Patch 4: `.claude/docs/system-inventory.md` (against main checkout)

```diff
--- a/.claude/docs/system-inventory.md
+++ b/.claude/docs/system-inventory.md
@@ -148,7 +148,7 @@
 | `skills/`, `commands/`, `rules/`, `hooks/`, `output-styles/`, `plans/` | Core system (counts live in the component table above, snapshots + count commands, never trust stale numbers) | documented above |
 | `docs/` | This file + `research-rigor.md` + `auxiliary-skills-matrix.md` | on-demand references |
 | `evals/` | Golden-prompt regression harness: deterministic graders + runner + real-failure cases (count: `wc -l .claude/evals/cases.jsonl`). Tracked, NOT synced. Run per meta-config change | live |
-| `scripts/` | `doctor.ts`: one-table health check: sync status (Claude + Codex + Grok), `claude plugin validate`, suite, budget ratchet, privacy grep, sessions-today by model, **context shape 7d** (`bun run doctor`) · `usage-profile.ts` + `lib/*`: SHAPE of the token spend from `~/.claude/projects/**/*.jsonl` (context per message, share above the 200k ceiling, top-session share, tool output by tool and Bash family); `bun run usage [--days N] [--cap N]`; feeds the doctor's Context row · `lib/host-config.ts`: one context/effort policy for every host (Claude `autoCompactWindow`/`effortLevel`, Codex `model_auto_compact_token_limit`/`model_reasoning_effort`, Grok `auto_compact_threshold_percent`/`default_reasoning_effort`), consumed by `sync-codex`/`sync-grok` · `budget.ts` + `lib/budget.ts` + `lib/budget-snapshot.json`: always-loaded token budget with a **0 %** ratchet enforced by `__tests__/budget.test.ts` (`bun run budget`, `--update` after a ratified size decision) · `flow-state.ts` + `lib/flow-contract.ts`: verified lifecycle transitions, disjoint review decisions and recoverable artifact projection; contract: `docs/flow-contract.md` · `gate.ts`: deterministic validation of what an agent CLAIMS it did (artifacts, delta-vs-baseline diff cross-check, verdict self-consistency, suite, protected paths, self-integrity); delta-not-absolute-state, patterns derived from the user/global/project settings union, and a self-integrity check. Tracked and **synced** (sync-trap class closed: synced components instruct `bun .claude/scripts/...`) | live |
+| `scripts/` | `doctor.ts`: one-table health check: sync status (Claude + Codex + Grok), `claude plugin validate`, suite, budget ratchet, privacy grep, sessions-today by model, **context shape 7d** (`bun run doctor`) · `usage-profile.ts` + `lib/*`: SHAPE of the token spend from `~/.claude/projects/**/*.jsonl` (context per message, share above the 200k ceiling, top-session share, tool output by tool and Bash family); `bun run usage [--days N] [--cap N]`; feeds the doctor's Context row · `delegate.ts` + `lib/delegate-roles.ts`: cross-host role-based separate-terminal/headless agent launcher (`Skill(delegate)`, profiles in `.claude/skills/delegate/roles/`) · `delegation-report.ts`: subagent + `delegate.ts` startup floors, compactions, read-only vs state-changing `general-purpose` split, omitted-model `Explore` runs and `haiku-brake.log` hits (`bun run delegation [--days N]`) · `lib/host-config.ts`: one context/effort policy for every host (Claude `autoCompactWindow`/`effortLevel`, Codex `model_auto_compact_token_limit`/`model_reasoning_effort`, Grok `auto_compact_threshold_percent`/`default_reasoning_effort`), consumed by `sync-codex`/`sync-grok` · `budget.ts` + `lib/budget.ts` + `lib/budget-snapshot.json`: always-loaded token budget with a **0 %** ratchet enforced by `__tests__/budget.test.ts` (`bun run budget`, `--update` after a ratified size decision) · `flow-state.ts` + `lib/flow-contract.ts`: verified lifecycle transitions, disjoint review decisions and recoverable artifact projection; contract: `docs/flow-contract.md` · `gate.ts`: deterministic validation of what an agent CLAIMS it did (artifacts, delta-vs-baseline diff cross-check, verdict self-consistency, suite, protected paths, self-integrity); delta-not-absolute-state, patterns derived from the user/global/project settings union, and a self-integrity check. Tracked and **synced** (sync-trap class closed: synced components instruct `bun .claude/scripts/...`) | live |
 | `learned/` | Runtime per-machine hook logs (gitignored; falls back to `~/.claude/learned/<project>/` when the project does not ignore it) | runtime |
 | `plans/` | Open plans, parked stubs and templates. A closed plan leaves the tree; git history keeps it (`plans/README.md` §Closed features) | live |
```

### Patch 5: `package.json` (against main checkout)

```diff
--- a/package.json
+++ b/package.json
@@ -11,6 +11,7 @@
     "doctor:fast": "bun .claude/scripts/doctor.ts --fast",
     "budget": "bun .claude/scripts/budget.ts",
     "usage": "bun .claude/scripts/usage-profile.ts",
+    "delegation": "bun .claude/scripts/delegation-report.ts",
     "skill-usage": "bun .claude/scripts/skill-usage.ts",
     "compliance": "bun .claude/scripts/compliance.ts",
     "check:config": "bun .claude/scripts/check-config.ts",
```

---

## 6. Evidence

### A. Live Option D headless launch probes (measured 2026-12-10)

Same small task against `/Users/oriol/Desktop/Bjumper/PERSONAL/REPO/poneglyph`: read `.claude/hooks/lib/haiku-budget.ts`, `.claude/hooks/lib/headless-models.ts`, `.claude/scripts/lib/hosts.ts` and return `BRAKE_TOKENS`, `CHEAP_TIER`, `HOST_ORDER` with exact `file:line`. Ground truth: `90_000` (`haiku-budget.ts:14`), `"claude-haiku-5-5"` (`headless-models.ts:8`), `["claude", "codex", "grok", "agy", "freehand"]` (`hosts.ts:12`).

| Probe | Command shape | Turn-1 `firstCtx` | Turns | Wall time | Cost (list) | Result quality |
|---|---|---:|---:|---:|---:|---|
| **1a. `claude -p` (append prompt, default settings)** | `claude -p --model claude-haiku-5-5 --effort medium --tools "Read,Grep,Glob" --strict-mcp-config --append-system-prompt "$ROLE" --output-format stream-json --verbose --no-session-persistence` (ran from worktree cwd) | **22,170** | 2 | **7.9 s** (6.3 s API) | **$0.0055** | 3/3 lines found, but read worktree `hosts.ts` (proving `cwd` must be set on spawn) and replied in Spanish due to loaded `outputStyle: Poneglyph` |
| **1b. `claude -p` (lean: `--system-prompt` + `--setting-sources ""`)** | `(cd <main> && claude -p --model claude-haiku-5-5 --effort medium --tools "Read,Grep,Glob" --strict-mcp-config --setting-sources "" --system-prompt "$ROLE" --output-format stream-json --verbose --no-session-persistence)` | **6,480** | 2 | **5.1 s** (4.0 s API) | **$0.0020** | **3/3 exact values + exact `file:line`**, clean plain English, zero ROBIN/Spanish noise; uses existing Claude subscription (no `ANTHROPIC_API_KEY`) |
| **2. `agy -p` (`gemini-4-carbon-medium`)** | `(cd <main> && agy --model gemini-4-carbon-medium --effort medium --output-format stream-json --disable-slash-commands -p="$PROMPT")` | **17,827** | 2 | **38.0 s** (35.0 s API: 10.5 s + 24.5 s) | **$0 Anthropic quota** (Gemini quota) | **3/3 exact values + exact `file:line`**, clean English (includes `ROBIN:` from `~/.gemini/config/AGENTS.md`) |

### B. Subagent & main-session baseline (regenerated verbatim on 2026-12-10)

Command: `bun .claude/plans/049-delegation-efficiency/delegation-report.ts` (saved under this plan directory in Phase 1; promoted to `.claude/scripts/delegation-report.ts` in Phase 2).

#### 1. Overview (14d and 30d from `~/.claude/projects/**/*.jsonl`)

| Surface / `agentType\|model` | 14d `n` · `firstCtx` p50/p90 | 14d compactions (runs %) · `>100k` | 30d `n` · `firstCtx` p50/p90 | 30d compactions (runs %) · `>100k` | 30d `hasBash` / `hasMcp` / `hasWeb` |
|---|---|---|---|---|---|
| Main sessions (≥2 turns) | 143 · **50,990 / 70,898** | — | 429 · **42,297 / 58,787** | — | — |
| `Explore\|haiku` | 167 · **12,764 / 17,136** | 42 (41 runs, 25%) · 0 | 400 · **12,369 / 14,329** | 82 (81 runs, 20%) · 6 | **244 / 17 / 123** |
| `Explore\|sonnet` | — | — | 40 · **12,044 / 14,330** | 11 (11 runs, 28%) · 0 | 28 / 0 / 1 |
| `Explore\|opus` *(omitted `model`)* | 4 · **12,656 / 13,414** | 0 · **42** | 7 · **12,306 / 13,414** | 0 · **63** | 7 / 0 / 1 |
| `web-fetch\|haiku` | 16 · **5,815 / 6,741** | 5 (4 runs, 25%) · 0 | 19 · **5,916 / 6,741** | 5 (4 runs, 21%) · 0 | 0 / 0 / 19 |
| `general-purpose\|haiku` | 71 · **29,993 / 49,166** | 33 (18 runs, 25%) · 2 | 181 · **30,998 / 44,197** | 94 (65 runs, 36%) · 2 | 103 / 7 / 80 |
| `general-purpose\|sonnet` | 16 · **29,958 / 30,625** | 0 · 0 | 90 · **30,155 / 45,870** | 93 (33 runs, 37%) · 13 | 78 / 0 / 2 |
| `general-purpose\|opus` | 8 · **36,185 / 36,359** | 0 · 49 | 91 · **31,223 / 37,177** | 4 (4 runs, 4%) · 1,850 | 85 / 4 / 6 |
| `critic\|opus` | 424 · **25,627 / 30,011** | 0 · 563 | 947 · **18,807 / 28,562** | 0 · 2,562 | 909 / 0 / 112 |

#### 2. `general-purpose` CLI tool-class split (`bash-ro` vs `bash-write` separated; every row sums exactly to `n`)

| Slice | `n` (CLI) | Non-CLI | CLI `firstCtx` p50 | State-changing (`edit` + `bash-write` + `mcp`) | Pure `web` (→ `web-researcher`) | Read-only target (`bash-ro` + `local-ro` → `code-explorer` / `Explore`) | Sum check |
|---|---:|---:|---:|---|---|---|---|
| `haiku` 14d | 57 | 14 | 29,902 | **10** (`1 + 9 + 0`, 18%) | **34** (60%) | **13** (`1 + 12`, **23%**) | `10+34+13 = 57` |
| `haiku` 30d | 163 | 18 | 30,998 | **73** (`55 + 18 + 0`, 45%) | **62** (38%) | **28** (`11 + 17`, **17%**) | `73+62+28 = 163` |
| `sonnet` 14d | 16 | 0 | 29,958 | **12** (`0 + 12 + 0`, 75%) | **0** (0%) | **4** (`2 + 2`, **25%**) | `12+0+4 = 16` |
| `sonnet` 30d | 90 | 0 | 30,155 | **66** (`7 + 59 + 0`, 73%) | **0** (0%) | **24** (`13 + 11`, **27%**) | `66+0+24 = 90` |
| `opus` 14d | 8 | 0 | 36,185 | **4** (`4 + 0 + 0`, 50%) | **0** (0%) | **4** (`1 + 3`, **50%**) | `4+0+4 = 8` |
| `opus` 30d | 91 | 0 | 31,223 | **79** (`66 + 13 + 0`, 87%) | **1** (1%) | **11** (`5 + 6`, **12%**) | `79+1+11 = 91` |

#### 3. Sibling-plan rows (Plan 047 `web-researcher`, same command)

| Row ID (`owner`) | 14d baseline | 30d baseline |
|---|---|---|
| `web-isolation-rate` (`047-web-researcher`) | **16.8%** (16/95) | **11.0%** (19/172) |
| `web-researcher-purity` (`047-web-researcher`) | 0 of 0 runs | 0 of 0 runs |
| `web-researcher-toolsearch` (`047-web-researcher`) | `web-researcher`: 0/0 · all pure-web: **79/95** | `web-researcher`: 0/0 · all pure-web: **153/172** |
| `lead-web-bleed` (`047-web-researcher`) | `WebSearch` 74 · `WebFetch` 35 (`>=10 KB`: 0) | `WebSearch` 145 · `WebFetch` 118 (`>=10 KB`: **9**) |

#### 4. `haiku-brake.log` (all-time, same command)

`Explore`: `narrow` 72, `read` 8, `deny` 2 (82 total) · `general-purpose`: `narrow` 71, `read` 8 (79 total).

### C. How the user will know it helps

Run `bun run delegation --days 14` two weeks after shipping (zero synthetic eval spend; reuses `.claude/evals/` unit suite for regressions only):
1. **`delegate.ts` startup floor**: `code-explorer` / `doc-reader` / `web-researcher` headless Haiku runs hold `firstCtx p50 ≤ 8k` (vs 12.8k `Explore`, 30k `general-purpose`, 51k interactive).
2. **Read-only `general-purpose` misrouting** *(measured strictly on `bash-ro + local-ro`, excluding `edit` and `bash-write`)*: drops from **23% (14d) / 17% (30d)** on Haiku and **25% (14d) / 27% (30d)** on Sonnet to **<5%**.
3. **Web work off `Explore` and `general-purpose`**: pure `web` runs on `general-purpose|haiku` (34/14d, 62/30d) and `Explore|haiku` `hasWeb` (123/30d) shift onto `web-researcher` (zero `Bash`/MCP surface).
4. **Silent Opus `Explore` runs**: drops from **4/14d (7/30d)** to **0** (for non-security calls omitting `model`).

---

## 7. Tests

Real tests that fail without the feature:

1. **`.claude/scripts/__tests__/delegate.test.ts`** *(new)*:
   - Role profile parser/validator: rejects mismatched `name`/stem, missing `tools` on Claude, `readOnly: false` paired with `loadSettings: false`, or Opus/Fable default model (`EXPENSIVE_MODEL_RE`).
   - Project override precedence: `<tmp-cwd>/.claude/roles/<role>.md` wins over core `.claude/skills/delegate/roles/<role>.md`.
   - Host argv builders (`claude`, `agy`, `codex`, `grok`, `freehand`, `aos`): verifies `--tools`, `--strict-mcp-config`, `--setting-sources ""`, `--system-prompt` (lean read-only) vs `--append-system-prompt` without `--setting-sources ""` (write), explicit `cwd` vs `workspace: empty-tmp` (`-C $TMPDIR` on Codex), `--allow-expensive` refusal, `--allow-write` gate, and security-sweep Haiku refusal.
   - Stream parsers (`parseClaudeStream`, `parseAgyStream`) extract exact `firstCtx`, `turns`, `costUsd`, and answer text from captured fixtures.
   - Read-only `git status --porcelain` post-check flags any unexpected file mutation.
2. **`.claude/scripts/__tests__/delegation-report.test.ts`** *(new)*:
   - Verifies `isStateChangingBash()` splits `bash-ro` (`git status`, `rg`, `bun test`) from `bash-write` (`git commit`, `rm`, `sed -i`, `>`, `npm install`, `aos create`).
   - Verifies `classifyTools()` buckets sum identically to `n`, deduplicated `message.id` usage parsing, `compact_boundary` run vs event counts, `Explore|opus` detection, `haiku-brake.log`, `delegation.log`, `WEB_RESEARCHER_ROWS` (`web-isolation-rate`, `web-researcher-purity`, `web-researcher-toolsearch`, `lead-web-bleed`), and `--rows <module.ts>` custom sibling row loading.
3. **`.claude/hooks/__tests__/agent-hooks.test.ts`** *(updated)*:
   - Fails without `defaultExploreModel`: asserts `PreToolUse(Agent)` on `{ subagent_type: "Explore", prompt: "list hook files" }` with `CLAUDE_CODE_SUBAGENT_MODEL=haiku` returns `updatedInput.model === "haiku"`, appends `BUDGET_LINE`, **and asserts `additionalContext` does NOT contain the `modelNudge` warning** (proving `modelNudge` runs on the updated input).
   - Asserts security sweeps (`{ subagent_type: "Explore", prompt: "audit JWT auth tokens for vulnerabilities" }` omitting `model`) are **NOT** silently downgraded to Haiku and **DO** receive the warning.
   - Asserts explicit `Explore(model: "sonnet"|"opus"|"inherit")` and `Plan` keep their existing behavior.
4. **`bun run check:config`** *(existing gate)*:
   - Validates `.claude/skills/delegate/SKILL.md` (`Definition of Done`, `Quality Bar`, metadata, local links).

---

## 8. Risks

| Risk | Mitigation |
|---|---|
| `--setting-sources ""` on lean `claude -p` disables user/project hooks inside that child process (`remote-git-gate`, `security-gate`, `haiku-context-brake`) | Enforce in `delegate-roles.ts` that `loadSettings: false` is **only valid when `readOnly: true`** AND `--tools` strictly omits `Bash`, `Edit`, `Write`, `NotebookEdit`, `Agent`, plus `--strict-mcp-config --permission-mode dontAsk --max-budget-usd`. Write-capable roles (`code-writer`) force `loadSettings: true` so all hooks and repo `CLAUDE.md`/rules stay active |
| Child process runs in wrong directory (caught live in Probe 1a: read worktree `hosts.ts` instead of main checkout) | Always pass explicit `cwd` to `Bun.spawn()` (defaulting to caller's `--cwd` or `process.cwd()`) and echo `cwd` in `brief.md` |
| Unrequested other-provider call violates `CLAUDE.md` §Agents and skills ("ask first for an unrequested other-provider call") | `delegate.ts` detects active host (`CLAUDECODE`, etc.) and defaults to same-provider harness unless `--harness` is passed with `--provider-approved` (after user consent or explicit user ask) |
| Live AOS terminals (`--via aos`) clutter the user's Deck if left running | Default `--via aos` one-shot runs to `--auto-close` (`aos stop <id> && aos rm <id>` after reply); require explicit `--keep-open` for multi-turn sessions |
| `agent-hooks.ts` has uncommitted edits in the main checkout | Keep `defaultExploreModel()` + `isSecuritySweep()` as isolated exported helpers invoked in 2 lines at `agent-hooks.ts:249-251` (main) / `:228-230` (worktree) for clean rebase |

---

## 9. Open questions for the user

1. **Default harness for read-only roles (`code-explorer`, `doc-reader`, `web-researcher`) when called from a Claude Code Lead**:
   - **Recommended**: **`claude` (`claude-haiku-5-5`, lean mode)** by default — measured **6,480 start tokens, 5.1 s wall time, $0.0020/run** (7.5× faster than `agy -p`'s 38 s and zero cross-provider approval friction); use `--harness agy` (`gemini-4-carbon-medium`, 17.8k start, 38 s, **$0 Anthropic quota**) when the user explicitly opts into Gemini quota offload or for >100 KB `doc-reader` files.
2. **Should `code-explorer` allow read-only `Bash` by default, or only `Read, Grep, Glob` unless `--allow-ro-bash` is passed?**
   - **Recommended**: **`Read, Grep, Glob` only by default** (hard platform guarantee with `loadSettings: false`, zero shell surface; verified 6,480 start tokens and 3/3 accuracy in Probe 1b). Passing `--allow-ro-bash` adds `Bash` and flips `loadSettings: true` so `remote-git-gate.ts` stays active.
3. **Result return size threshold for `delegate.ts` stdout**:
   - **Recommended**: print the full result inline to stdout when `result.md ≤ 4 KB` (~1k tokens), plus always write `$TMPDIR/poneglyph-delegate/<run-id>/result.md` and print only a 40-line preview + path when `> 4 KB` so large answers never flood the Lead's context.
