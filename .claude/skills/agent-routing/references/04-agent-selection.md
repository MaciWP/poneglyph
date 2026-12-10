---
parent: agent-routing
name: agent-selection
description: Signal→agent selection matrix, multi-agent patterns, anti-patterns.
---

# Agent Selection

## Contents

- [Exploration Decision Matrix (Volume × Complexity)](#exploration-decision-matrix-volume-complexity)
- [Selection Matrix](#selection-matrix)
- [Multi-Agent Patterns](#multi-agent-patterns)
- [Parallelization & Batch Operations](#parallelization-batch-operations)
- [Anti-Patterns](#anti-patterns)

> **Delegation doctrine** (inline-first; agents = parallel READ-ONLY fan-out; write fan-out = explicit opt-in; the 3 costs): canonical in `SKILL.md` §Delegation doctrine + P8. This file selects WHICH primitive once fan-out is already justified by the tree.

## Exploration Decision Matrix (Volume × Complexity)

Before any exploration, decide HOW to read the codebase. **The exploration primitive is `Explore`** (built-in; empirical score 83) with an explicit `model`: unnamed, it inherits the Lead's model. Tier classes and runtime name resolution: `docs/harness-adapters.md` §Model tiers. Independent areas → one `Explore` per area in the same message.

| | LOW complexity (direct read) | HIGH complexity (relationships, architecture) |
|---|---|---|
| **LOW volume** (1-2 files) | Lead `Read` directly: no delegation | Lead `Read`/Grep inline, or `Explore` |
| **HIGH volume** (≥3 files, long logs or outputs) | `Explore` on the cheapest tier: best fit | `Explore` on the cheapest tier, one per area; mid tier only for security work |

Plus: design-doc audits, cross-file consistency checks, and full-file reads → `Explore` or `Skill(delegate)` (`code-explorer`/`doc-reader`). **Never route pure web research to `Explore`** (it carries `Bash` and MCP tools): route search+fetch to `Skill(delegate)` `--role web-researcher` (~6.5k lean session, all 5 hosts) and single known URLs to built-in `web-fetch` (~5.9k). Never pass secrets or private code in a web-researcher brief.

### Derived rules

| Rule | Reason |
|-------|-------|
| The Lead reads 1-2 files inline | For bulk read-only exploration, use `Explore` (not a work-spawn). |
| LOW Volume + LOW Complexity = direct Read | A scout adds a hand-off and seconds for nothing; money is not the reason (a cheapest-tier scout costs about $0.003, eval 2026-10-08). |
| Files the Lead will edit, the Lead reads | The KNOW step is never delegated: a scout's summary is not the code. |
| Exploration primitive = `Explore` with an explicit model | Empirical score 83; there is no custom `scout` agent. |
| Deeper synthesis past Explore's window | Narrower cheapest-tier scouts, or inline when the Lead needs the text itself. |
| Parallel axis: "change difficulty" | If after exploring you must implement a difficult change, invoke `flow` skill (plan phase) (independent of the exploration axis). |

### Primitive by context need (CC ≥2.1.232)

| Need | Primitive | Model |
|------|-----------|-------|
| Fresh-context review (plan, feature, design doubt) | `critic` (`dev-workflow` `references/03-critic-loop.md`) | none passed: the agent file pins it |
| Other adversarial check | `general-purpose` | explicit: top tier for a verify/judge (`CLAUDE_CODE_SUBAGENT_MODEL` would silently give it the cheap tier) |
| Read-only sweep over the session's own thread | `subagent_type: "fork"` (inherits conversation + prompt cache) | parent's model, override ignored |
| Separate-session read-only worker (any host, lowest floor / cross-quota) | `Skill(delegate)` (`--role code-explorer \| doc-reader`) | role default (`claude-haiku-5-5` ~6.5k / `agy` Gemini 4 Carbon); mid tier for security |
| Local codebase sweep (in-process Claude, no pure web) | `Explore` (~12.5k floor; includes `Bash` and MCP) | explicit cheapest tier; **security sweeps must pass explicit mid tier (`sonnet`) and never omit `model`** |
| Pure web search + fetch (untrusted pages, all 5 hosts) | `Skill(delegate)` `--role web-researcher` (headless default; `--resume` / `--via aos` for multi-turn) | role default (`claude-haiku-5-5` ~6.5k / `agy` Gemini 4 Carbon); mid tier for dense RFC/refuter |
| Single known URL fetch (Claude Code, no search) | `web-fetch` (~5.9k built-in) | explicit cheapest tier (`haiku`) |
| Quick read-only question | `Explore` | explicit cheapest tier, `effort: "medium"` (`03-complexity-routing.md` §Model Routing) |

All three run in the background by default, the result arrives as a task notification; never predict it. All three are built-in agents: no approval needed (CLAUDE.md §Agents and skills).

### Parallel axis: Change difficulty

The matrix above decides **exploration**. The difficulty of the **change that follows** is an independent axis:

| Change | Action after exploration |
|--------|-------------------------|
| Trivial (1 line, rename) | Lead inline |
| Standard (1 file, clear pattern) | Lead inline (`Skill('build')` in a /flow-lifecycle) |
| Multi-file / architectural (one unit) | Lead inline (`Skill(flow, "plan")` first at high complexity) (≥4 independent HUs: inline sequential unless the user opts in to parallel worktree agents) |

A task can be **HIGH Volume exploration + trivial change** (lots to read, little to change) or **LOW Volume + complex change** (little to read, lots to think). Decide each axis separately.

---

## Selection Matrix

The "Suggested skills to Read (for delegation)" column lists `.claude/skills/<name>/SKILL.md` paths the Lead should include in the delegation prompt's `[RELEVANT SKILLS FOR THIS TASK]` block (Arch H). Max 3 per delegation. Pick the ones whose paths actually match the task context; skip the column if none apply. **Domain-specific skills (Django, React, OpenAPI, etc.) now live as project skills** under each repo's `./.claude/skills/`, check the project's path rules or skill conventions to discover them. The global skills listed below are cross-project patterns only.

| Signal | Execution | Skill/Mode | Suggested skills to Read (Arch H) | Fallback |
|--------|-----------|------------|-------------------------------------------|----------|
| implement, create, fix, build | `flow` (build phase) inline by default | (by prompt) | (match domain via skill-matching) | none |
| refactor, extract, simplify, restructure | inline | pr-review (maintainability lens) | pr-review | none |
| merge conflict, git conflict | inline | (prompt context) | none | none |
| docs, sync, documentation | inline | (doc task) | none | none |
| bug documentation, knowledge base | inline | troubleshooting | troubleshooting | none |
| review, validate, check (generic) | `Skill(flow, "review")` inline + ONE fresh-context read-only reviewer (P1 exception) | standard mode | pr-review | none |
| security, audit, vulnerability, owasp | `Skill(flow, "review")` + `Skill('security-audit')` | security-audit | security-audit | none |
| code quality, smells, SOLID, complexity | `Skill(flow, "review")` / pr-review (maintainability lens) | pr-review (maintainability lens) | pr-review | none |
| performance, slow, bottleneck, N+1 | `Skill(flow, "review")` / pr-review (performance lens) | pr-review (performance lens) | pr-review | none |
| plan, design, decompose, RFC, architecture, contract | Lead via `Skill(flow, "plan")` | (no dedicated agent) | decide (heavy tier) (for design risk), pr-review | none |
| >3 subtasks, breakdown, dependencies | Lead via `Skill(flow, "plan")` | (decomposition in skill) | none | none |
| find, explore, search codebase | `Explore` (built-in), one per area, one message | none | none | Lead `Read` inline |
| error, failing, debug, diagnose | Lead via `Skill('troubleshooting')` | (no dedicated agent) | troubleshooting | fix inline (obvious fix) |

## Multi-Agent Patterns

| Pattern | Execution | When |
|---------|-----------|------|
| **Explore then Build** | `Explore` (read) → inline build | exploration provides context, Lead implements inline |
| **Plan then Build** | Lead `Skill(flow, "plan")` → inline build (sequential; write fan-out = opt-in) | complexity >60 |
| **Build then Review** | inline build → `Skill(flow, "review")` | mandatory for multi-file changes |
| **Diagnose then Fix** | Lead `Skill('troubleshooting')` → fix inline | diagnosis before fix |
| **Worktree Parallel** | ≥4 parallel WRITE agents with `isolation: 'worktree'`, explicit user opt-in only | user opted in (ultracode) AND files may overlap |
| **Security Review** | `Skill(flow, "review")` + `Skill('security-audit')` | auth/security changes |
| **Tiered Build** | Lead `Skill(flow, "plan")` Mode B contracts → inline sequential | medium complexity, 2-3 domains with shared interfaces |
| **Team Parallel** | Team mode (experimental) | 3+ independent domains negotiating interfaces, complexity >60 |

### Reviewer wiring

First resolve explicit consultations with the
[consultation route](../../../docs/harness-adapters.md#consultations). The native delegation
recipes below do not override those routes or their authorization requirements.

How the capabilities of the former custom agents map onto the current model (`Workflow` is denied):

| Capability (historical agent) | Now | Fan-out trigger |
|---|---|---|
| implement (was `builder`) | `flow` (build phase) inline by default | Parallel write agents need explicit opt-in |
| validate (was `reviewer`) | `flow` skill (review phase) inline | code review at every level → **the `critic` agent**, full scope (P1 exception); decision review → panel via `compare-and-decide` (heavy tier) |
| explore (was `scout`) | `Explore` (built-in) | independent sweeps → parallel `Explore`, one per area, one message |
| generator→validator | generator inline, validator = ONE fresh-context reviewer | Four-Eyes inside a team: NOT a new spawn decision (spawn-tree P7) |

For CODE review the dispatch target is **ONE fresh-context read-only reviewer, the `critic` agent** (panels measured as the weak form for code: verifier gap, LLM-judge ensembles ~80% FP). The author≠evaluator lesson is preserved via fresh context, not lens count. Panels (≥4 perspectives) remain the form for DECISION review (`compare-and-decide` (heavy tier)) and read-only research fan-out.

## Parallelization & Batch Operations

When delegating or reading, decide PARALLEL vs SEQUENTIAL per call, not per session. Parallelize everything independent; sequence only on real dependency.

### Parallel vs Sequential

| Parallel (same message) | Sequential (wait for result) |
|-------------------------|------------------------------|
| 3+ independent Reads | Edit after Read on the same file |
| 2+ different Glob patterns | Write that depends on Read |
| 2+ independent Agent spawns | Agent that needs prior agent's output |
| Multiple Grep queries on different symbols | Grep after creating a file |
| WebSearch + WebFetch (read-only fetches) | Any tool consuming previous output |

**Anti-pattern**: reading files one by one or spawning agents sequentially when independent → batch in one message.

### Cascading Cancel: the parallelization risk

When a message contains N parallel tool-calls and **one fails**, the others in the same message are cancelled. To avoid losing batch work:

| Rule | Reason |
|------|--------|
| Isolate fragile operations | Network calls (`WebFetch`, `git fetch`), filesystem writes, or `npm install` go in their OWN message. Their failure must not drag local Reads/Greps with them. |
| Parallel Edits only on disjoint paths | Never 2 `Edit` on the same file in the same message. |
| No parallel `Bash(cd <subdir>)` | `cwd` does not persist between Bash calls. Always use absolute paths. |
| When in doubt, sequential | Cost of an extra message < cost of reverting a cancelled batch. |

**Safe example**: `Read(a.ts) + Read(b.ts) + Grep("foo") + Glob("**/*.test.ts")` in one message: read-only, independent, disjoint paths.

**Risky example**: `Edit(file.ts) + WebFetch(url) + Bash("git push")`: if `WebFetch` fails, the `Edit` is cancelled and `git push` does not run. Split into 3 sequential messages.

---

## Anti-Patterns

| Anti-Pattern | Problem | Use Instead |
|--------------|---------|-------------|
| The Lead sweeping ≥3 files or an unknown area itself | fills the Lead's context at the top-tier price | `Explore` on the cheapest tier, one per area |
| A read-only unit on `general-purpose` | starts with about three times the context of `Explore` | `Explore` with an explicit model |
| `flow` skill (plan phase) at low complexity or for an obviously trivial task | overkill, slows execution | act inline |
| skipping `flow` (review phase) after multi-file changes | quality risk | `Skill(flow, "review")` checkpoint |
| no `flow` (plan phase) at high complexity | uncoordinated, error-prone | Lead `Skill(flow, "plan")` → inline (≥4 HUs → inline sequential) |
| ≥4 parallel write agents without worktree on overlapping files | Write conflicts | `isolation: "worktree"` per unit |
| team mode for <3 domains | 3-7x cost with no real benefit | inline, or parallel read-only agents |
| team mode for dependent domains | file conflicts between teammates | sequential inline |
| Reading files one by one | Latency + context overhead | Batch 3+ Reads in one message |
| Sequential agents with no dependency | Wasted parallelism | Spawn in one message |
| Glob → Read → Grep when Glob+Grep would suffice | Round-trips add up | Glob + Grep in same message |
| Edit without prior Read | risk of stale content | Read first, then Edit sequentially |
| Delegating 1-3 write units | wasted cost+latency, no parallelism return | Main session for writes (P8); reads follow the volume rule (P3) |
