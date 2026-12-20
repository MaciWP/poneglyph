# Loops Playbook: `/goal` and `/loop` in poneglyph

How to use Claude Code's native autonomous-iteration primitives **without breaking poneglyph doctrine**. This is the reference; the rule of thumb lives in `SKILL.md` Step 4.

> **Origin**: analysis of a "stop prompting, design loops" video. The video's *concept* is sound and partly already ours; its *headline mode* (unattended 24/7 self-judging loops) is not. This playbook adopts the compatible part and documents why the rest is rejected.

## The two native primitives (verified against official docs)

| | `/goal <condition>` | `/loop [interval] [prompt\|/cmd]` |
|---|---|---|
| **What** | Keeps the session working **turn after turn** until a stop condition holds | Re-runs a prompt **on a schedule** (or self-paced) |
| **Stop oracle** | The host's small fast model judges the condition after each turn, reading **only the transcript**; it does **not** run commands or read files | `Esc`, self-pace completion, or 7-day auto-expiry |
| **Scope** | Session-scoped Stop hook; restored on `--resume` (counters reset) | Session-scoped cron; restored on `--resume` if unexpired |
| **Interval** | n/a (immediate next turn) | `s`/`m`/`h`/`d`; omit → self-paced (1m–1h); requires CC running + idle |
| **Cancel / kill** | `/goal clear` (aliases: stop/off/reset/cancel) | `Esc` / `CronDelete` / `CLAUDE_CODE_DISABLE_CRON=1` (global) |
| **Default prompt** | n/a | bare `/loop` → built-in maintenance prompt, or `.claude/loop.md` if present |
| **Versions** | CC 2.1.139+ | CC 2.1.72+ |

Sources: `code.claude.com/docs/en/goal`, `…/scheduled-tasks`. The "evaluator judges, does not execute" mechanic is the conservative design assumption: even if the evaluator could execute, dumping evidence into the transcript (below) stays correct.

## The one rule that makes loops doctrine-safe

**The stop oracle reads only the transcript. So an autonomous loop is only as trustworthy as the evidence it surfaces.** Two consequences:

1. **Use an EXTERNAL, OBJECTIVE oracle, never let the model judge its own work.** This is the video's own "jewel" (maker ≠ auditor, Addy Osmani) and our Commandment IV. Phrase goal conditions against machine-checkable facts and **run the check, printing its output into the conversation** so the evaluator can see it:
   - ✅ `/goal US3 is built and `bun test ./.claude/hooks/` is green and lint is clean and the review verdict is APPROVE — print each command's output before judging`
   - ❌ `/goal keep improving the report until it's perfect` ← model self-judging; unbounded; the exact bias the video warns against.
2. **Bound it.** Add an explicit exit clause (`or stop after N turns`) to every `/goal`; rely on `/loop`'s 7-day expiry plus an iteration/budget cap. Log token spend (cost discipline).

## DAME → poneglyph (the video's framework, already 3/4 ours)

| DAME piece | poneglyph equivalent |
|---|---|
| **D**, trigger | native `/goal` (until-condition) / `/loop` (recurring), the only piece poneglyph lacked; now adopted, not built |
| **A**: agent (maker) | `flow` skill (build phase, inline-first) |
| **M**: verifiable meta | `flow` (review phase) + quality gates + `flow` (test-plan phase) oracle = the external auditor |
| **E**: state (out of chat) | `state.json`, `plans/`, `memory/`, living-spec loop |

## Doctrine-compatible recipes (ranked value/risk)

### ✅ R1: Goal-loop over an ALREADY-GATED build→review (high value, low risk)
The human approved spec/tasks at hard gates 1→2 and 2→3 *before* the loop; the loop only grinds an approved HU to a green, machine-checkable bar.
```
/goal Advance the active /flow-lifecycle plan: for each pending HU in state.json, run build then
review; stop when all HUs are closed AND `bun test ./.claude/hooks/` is green AND the review
verdict is APPROVE. Print test output and the verdict each turn. Stop after 15 turns.
Never cross an un-approved hard gate: if one is pending, stop and report.
```

### ✅ R2: Recurring read-only research/audit (medium-high value, low risk)
Read-only ⇒ no destructive-mutation risk ⇒ no human gate needed. The video's "leave it marked for the morning", minus the write risk.
```
/loop 2h Re-run a read-only consistency pass over .claude/ and append new findings to the audit report.
```

### ✅ R3: `Monitor` / interval `/loop` to await background work (medium value, ~zero risk)
Poll a CI run or remote queue and resume when state flips. Use the `Monitor` tool (more token-efficient than re-prompting) or `/loop <interval>`. `ScheduleWakeup` (self-paced `/loop`) and `Workflow` are in `permissions.deny` because their schemas cost ~1.7k and ~2k context tokens on every message; move one to `ask` in `settings.global.json` and sync when a case needs it.

### 🚫 Rejected: and why (this IS "using the whole video": map each element, adopt or reject with reason)

| Video element | Verdict | Reason |
|---|---|---|
| Loop concept = trigger + verifiable meta + state | **Adopt** (R1–R3) | Sound; mostly already ours |
| maker ≠ auditor (external verifier) | **Adopt as the core rule** | It's Commandment IV; drives "external oracle + evidence in transcript" |
| State outside the chat (files/json/md) | **Already have** | `state.json` / `plans/` / `memory/` |
| `/goal` (closed) and `/loop` (open) triggers | **Adopt natively** | `/goal` + `/loop` are built-in; no component to build |
| Schedule/cron + event triggers | **Adopt where read-only** (R2) | cron via `schedule`/`/loop`; events via Channels: gated/read-only only |
| Open-ended "improve forever" self-judged loop | **Reject** | Model judges itself → violates maker≠auditor AND Commandment III; unbounded |
| Unattended build/write without the factory grant and its gates | **Reject** | Bypasses hard gates 1→2/2→3; re-triggers the inline-first quality regression. A factory session (`docs/factory-mode.md`) is the allowed form: approved ticket, launcher grant, draft PR, merge kept by the user |
| Bespoke poneglyph "loops engine" / custom `/goal` command | **Reject** | Native primitives cover R1–R3; rows against `prune > add` (Cmd IX) |
| 4 machines 24/7, ROI 16×, $1M tokens, paid "motor agéntico" | **Out of scope** | Marketing, not load-bearing for "can poneglyph use loops?" |

## Loops + agents: where the evaluator goes blind

`/goal` and `/loop` live in the **main (Lead) session**, not inside agents. The `/goal` evaluator is a session Stop hook reading *"the conversation so far"* and *"does not call tools"*, so it sees the agent's **returned result, never its internal work** (the Agent tool hands back only the agent's final message). Consequences:

- **`/goal` is not per-subagent** (that would be `SubagentStop`); you cannot put `/goal`/`/loop` inside a subagent, they are interactive-session commands.
- **This reinforces inline-first.** A goal-loop is most reliable when the maker runs inline (the Lead surfaces tests/outputs/verdict to the transcript). With write fan-out, the oracle only sees summaries (summary degradation).
- **Rule**: inside a loop, use agents only for read-only fan-out; the Lead must **re-verify inline** anything the stop condition depends on (run the test itself, print the output), never trust an agent's "I did it".
- **Stronger judge**: don't try to make the evaluator smarter (its model is the global small-fast slot, no per-goal effort control). Put the strong judgment in a `flow` (review phase) step (the Lead, inline) and let the evaluator only check "is the review verdict APPROVE?", a cheap read over evidence already in the transcript.

## Effort selection for loops

Effort levels do not map one-to-one across models: measure a loop's effort on the model that runs it. The per-model defaults live in `docs/model-uplift-playbook.md` §4 and `settings.global.json`.

Effort changes mid-session through Log Pose: it sets the level per prompt, and the Lead corrects a wrong pick with `mcp__log-pose__set` (without Log Pose, only the user's `/effort` changes it). Project policy: skills carry NO `effort:` and inherit the session effort; `flow` runs its review phase at `xhigh`; `compare-and-decide`'s heavy tier escalates effort per-invocation instead. For "cheap bulk / xhigh on the hard step", route the hard step through `compare-and-decide`'s heavy tier or an `Agent` call with per-call `effort`. When a loop is stuck, `troubleshooting` §Stuck is the escalation rung; raise it with `mcp__log-pose__set` (or ask the user for `/effort xhigh`) if the deep pass needs it.

## Guardrails (non-negotiable for any adopted loop)
- **Hard gates are never crossed unattended.** A loop runs *after* a gate, or only on read-only work, or stops and reports when a gate is pending.
- **Objective stop**: tests + lint + review verdict, OR explicit max-iterations/budget. Print the evidence into the transcript.
- **Kill switch**: `/goal clear`, `Esc`, `CronDelete`, or `CLAUDE_CODE_DISABLE_CRON=1`.
- **Cost**: log token spend per loop run; lean on the 7-day expiry.

## Related
- `.claude/loop.md`: single generic doctrine-safe default for bare `/loop`, synced to `~/.claude/loop.md` (poneglyph is the global source, so one file serves project + global; other repos override locally)
- `troubleshooting` §Stuck: the escalation rung for a loop that stops converging
- `/flow-lifecycle` command: the gated lifecycle a goal-loop (R1) advances
- `flow` skill (review phase): the external auditor / stop oracle
