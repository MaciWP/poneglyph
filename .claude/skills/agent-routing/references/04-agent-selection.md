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

Before any exploration, decide HOW to read the codebase. **Two equal exploration primitives**: `Skill(delegate)` `--role code-explorer` (a headless worker on any host, `Read/Grep/Glob` only, ~4k floor) and `Explore` on the cheapest tier (built-in, ~12.5k floor, carries `Bash` and MCP), with the same cost per task and score. Pick `code-explorer` off Claude Code, in a batch or when the sweep must not run shell; `Explore` for a single sweep in Claude Code. `Explore` is never used after the user said "headless"; unnamed, its `model` inherits the Lead's. Tier classes and hosts: `docs/harness-adapters.md` §Model tiers. Independent areas → one worker per area (`delegate --batch`).

| | LOW complexity (direct read) | HIGH complexity (relationships, architecture) |
|---|---|---|
| **LOW volume** (a few reads or a grep) | Lead `Read` directly: no delegation | Lead `Read`/Grep inline, or `code-explorer` |
| **HIGH volume** (a sweep too wide for a handful of reads, long logs or outputs) | `code-explorer` / `doc-reader`: best fit | `code-explorer`, one per area; mid tier only for security work |

Plus: design-doc audits, cross-file consistency checks, and full-file reads → `Skill(delegate)` (`code-explorer`/`doc-reader`). **Never route pure web research to `Explore`** (it carries `Bash` and MCP tools): route search+fetch to `Skill(delegate)` `--role web-researcher` (~4k lean session; verified hosts in `docs/harness-adapters.md` §Model tiers) and single known URLs to built-in `web-fetch` (~5.9k). Never pass secrets or private code in a web-researcher brief.

### Derived rules

| Rule | Reason |
|-------|-------|
| The Lead makes a few reads or a grep inline | For bulk read-only exploration, use `Skill(delegate)` `code-explorer` (not a work-spawn). |
| LOW Volume + LOW Complexity = direct Read | A scout adds a hand-off and seconds for nothing; money is not the reason (a cheapest-tier scout costs about $0.003, eval 2026-10-08). |
| Files the Lead will edit, the Lead reads | The KNOW step is never delegated: a scout's summary is not the code. |
| Exploration primitive = `code-explorer` or `Explore` (cheapest tier) | Same cost and score; `code-explorer` runs on every host and has read-only tools. |
| Deeper synthesis past a scout's window | Narrower cheapest-tier scouts, or inline when the Lead needs the text itself. |
| Parallel axis: "change difficulty" | If after exploring you must implement a difficult change, invoke `flow` skill (plan phase) (independent of the exploration axis). |

### Primitive by context need (CC ≥2.1.232)

| Need | Primitive | Model |
|------|-----------|-------|
| Second opinion (plan, feature, design doubt) | another model through `aos-messages` (`references/consult.md`), on demand | that host's mid tier at `medium` |
| Other adversarial check | `general-purpose` | explicit mid tier (`CLAUDE_CODE_SUBAGENT_MODEL` would silently give it the cheap tier; the top tier runs only sessions) |
| Read-only sweep over the session's own thread | a session of its own (`aos create`); `subagent_type: "fork"` only with the Lead below the top tier | fork: parent's model, override ignored |
| Read-only worker: the default for cheap, search or headless agents | `Skill(delegate)` (`--role code-explorer \| doc-reader`) | role `hostOverrides` on the active host (~4k); mid tier for security |
| Local sweep in Claude Code when headless was not asked | `Explore` (~12.5k floor; includes `Bash` and MCP) | explicit cheapest tier; **security sweeps must pass explicit mid tier (`sonnet`) and never omit `model`** |
| Pure web search + fetch (untrusted pages, verified hosts) | `Skill(delegate)` `--role web-researcher` (headless only; `--resume` for multi-turn) | role `hostOverrides` on the active host (~4k); mid tier for dense RFC/refuter |
| Single known URL fetch (Claude Code, no search) | `web-fetch` (~5.9k built-in) | explicit cheapest tier (`haiku`) |
| Quick read-only question | `Skill(delegate)` `code-explorer` | explicit cheapest tier, `effort: "medium"` (`03-complexity-routing.md` §Model Routing) |

All three run in the background by default, the result arrives as a task notification; never predict it. All three are built-in agents: no approval needed (CLAUDE.md §Agents and skills).

### Parallel axis: Change difficulty

The matrix above decides **exploration**. The difficulty of the **change that follows** is an independent axis:

| Change | Action after exploration |
|--------|-------------------------|
| Trivial (1 line, rename) | Lead inline |
| Standard (1 file, clear pattern) | Lead inline (`Skill(flow, "build")` in a /flow-lifecycle) |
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
| review, validate, check (generic) | `Skill(flow, "review")` inline: ONE `pr-review` with its final re-check; Deep depth adds fresh-context finders per host | standard mode | pr-review | none |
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
| validate (was `reviewer`) | `flow` skill (review phase) inline | code review at every level → **`pr-review` with its final re-check**, inline; decision review → panel via `compare-and-decide` (heavy tier) |
| explore (was `scout`) | `Explore` (built-in) | independent sweeps → parallel `Explore`, one per area, one message |
| generator→validator | generator inline, validator = ONE fresh-context reviewer | Four-Eyes inside a team: NOT a new spawn decision (spawn-tree P7) |

For CODE review the target is **ONE review, `pr-review` with its final re-check** (panels measured as the weak form for code: verifier gap, LLM-judge ensembles ~80% FP; a fresh-context reviewer measured no detectable gain over the author's own re-check). A second opinion from another model is on demand through `aos-messages`. Panels (≥4 perspectives) remain the form for DECISION review (`compare-and-decide` (heavy tier)) and read-only research fan-out.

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
| The Lead sweeping more than a handful of reads or an unknown area itself | fills the Lead's context at the top-tier price | `Skill(delegate)` `code-explorer`, one per area |
| A read-only unit on `general-purpose` | starts at ~31.7k tokens against ~4k for a delegate worker | `Skill(delegate)` |
| An in-process subagent after the user said "headless" | breaks the transport the user named | `Skill(delegate)`, or report it blocked |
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
