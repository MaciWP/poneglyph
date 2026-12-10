---
id: "048-loop-guard"
created: "2026-12-10"
revised: "2026-12-10"
approved: "2026-12-10"
mode: full
phase: 2
status: approved
---

# 048 · Loop Guard

> `harness-config` verb: **Consult** (Phase 1 plan only) · Type: **T5 (Hook)** · Live docs & probes verified: 2026-12-10 (Claude Code 2.1.341 live probe + `index.d.ts`, Codex hooks docs, Grok Build hooks docs, local Antigravity `agy-customizations/docs/hooks.md`, `microsoft/TokenEconomizer` MIT License).

## 1. Goal, purpose and Definition of Done

- **Goal**: Detect when a coding agent is stuck in a loop that burns quota without progress and inject a factual warning telling it to stop repeating the approach and switch technique (per `CLAUDE.md:51` and `Skill(troubleshooting)` §Stuck). Runs across all five Poneglyph hosts as homogeneously and cheaply as each host allows, with **zero model calls**.
- **Purpose**: For the user running Claude Code (main thread and subagents), Codex, Grok Build, Antigravity (`agy`), and FreeHand under Poneglyph. Written doctrine (`CLAUDE.md:51`) alone is occasionally ignored mid-turn during failing retries and edit→test→same-error debugging cycles.
- **User decision (2026-11-05)**: Build Poneglyph's own hook; do **not** install Microsoft's `TokenEconomizer` plugin (`https://github.com/microsoft/TokenEconomizer`, **MIT License**, root `LICENSE`, verified 2026-12-10). Reimplement deterministic loop detection without copying code and without a judge-model call.

### Loop scope: what a model-free hook CAN vs CANNOT detect reliably

Evaluated across **4,036 transcripts** (13,814 turns, 184,398 tool calls, 8,714 errors; `bun .claude/plans/048-loop-guard/scan-loops.ts --days 30`):

| Loop class | Model-free hook? | Empirical evidence (4,036 transcripts) | Handling in this design |
|---|---|---|---|
| **1. Repeated identical tool failure** `(tool, same input, same full normalized error ≤ 8 KB)` — both bare retries and edit→test→same-error repeats | **CAN detect reliably** (on hosts exposing error text) | **17 non-deny** at `>=2` (13 real), **3** at `>=3` (0 real, 3 scratchpad A/B); **0** intervening-success FPs at `>=3`. | **Included (core rule)**: warn once at 2, escalate once at 3, silent at `>=4`. Do not reset on intervening edits when full error text is present. |
| **2. Debugging cycle: same full shell error across varying commands + edits** (`Bash` runs `bun test` → edit → `bun test foo.test.ts` → identical 8 KB normalized error) | **CAN detect reliably** (on hosts exposing full stderr) | **9 turns** at `>=3` with edits across 4,036 transcripts (**1** in last 30 days) — 3× more debugging loops than identical-command matching alone, with 0 truncation collisions thanks to 8 KB hashing. | **Included (secondary shell rule)**: warn once at 3 identical normalized shell errors within the turn (when strict rule did not already warn). |
| **3. State oscillation (`Edit` `A→B→A→B` / `Write` `H1→H2→H1`)** | **CAN detect deterministically**, but extremely rare | `Edit` single revert `A→B→A`: **16 turns** (often intentional rollback); true flip-flop `A→B→A→B`: **1 turn**; `Write` `H1→H2→H1`: **0 turns**. | **Deferred (Open Question 1)**: requires firing on every `Edit` across all turns to catch 1 event in 13,814 turns. |
| **4. Re-running the same failing test on errorless hosts** (`agy` passes only `"exit status 1"`, `hooks.md:268`; FreeHand sees only `pre_bash`) | **CANNOT distinguish unchanged error from different error** after an edit | Errorless simulation on `Bash`: without edit-reset, `@2` has **88% FP** (7/8) and `@3` has **100% FP** (5/5). With edit-reset, `@3` drops to **0% FP**. | **Adapted per host**: on `agy`, reset on successful edit + warn once at 3; on FreeHand, `pre_bash` soft one-shot block at 4 consecutive identical non-polling commands. |
| **5. Rewriting the same code / edit thrashing** (editing the same file repeatedly without identical errors or exact revert) | **CANNOT detect reliably** | Same file edited `>=5` times: **524 turns**; `>=8`: **240**; `>=10`: **145** — overwhelmingly normal feature implementation. | **Out of scope**: requires semantic progress judgment (a model). |
| **6. Semantic / moving-error debugging cycles** (each attempt yields a different error or reads unrelated files without converging) | **CANNOT detect reliably** | 177 non-deny multi-error turns in 30 days; only 3 had strict repeats and 1 had a repeated 8 KB Bash error. | **Out of scope**: model-free hooks cannot judge semantic convergence. |
| **7. `PreToolUse` hook denials & `permissions.deny` loops** | **CANNOT be seen by `PostToolUseFailure`** on Claude Code | Live probe on Claude Code 2.1.341 (2026-12-10) proved neither `PreToolUse` denials nor `permissions.deny` fire `PostToolUseFailure`. | **Out of scope** for `PostToolUseFailure`: those gates already return explicit denial reasons. |

- **Definition of Done**:
  1. Host-neutral detector (`.claude/hooks/lib/loop-guard.ts`) + thin multi-host CLI entrypoint (`.claude/hooks/loop-guard.ts`) built with zero new dependencies and zero model calls.
  2. Real-loop unit and CLI integration tests (`.claude/hooks/__tests__/loop-guard.test.ts`), including anonymized transcript fixtures, full-8KB non-collision fixtures, concurrency tests, and host-adapter tests, fail without the feature and pass with it.
  3. Committed outcome-metric scanner (`.claude/scripts/loop-scan.ts`, promoted from `.claude/plans/048-loop-guard/scan-loops.ts`) runs cleanly and reports the strict non-deny + shell-cycle baseline.
  4. Shared-file patches (Section 5) apply cleanly against the main checkout copies.
  5. `bun test .claude/hooks/__tests__/loop-guard.test.ts` and `bun run check:config` pass with 0 errors.
  6. 30-day evaluation & removal criterion (`N = 30` days) recorded in Section 6.

## 2. Reuse map, live probes, and Design A vs Design B

| Existing piece | Location | What it already does | Reuse / relationship |
|---|---|---|---|
| Doctrine & stuck budget | `CLAUDE.md:51`, `.claude/skills/agent-routing/references/07-error-recovery.md:19-29`, `.claude/skills/troubleshooting/SKILL.md:45-65` | States "same exact error 2 times → one pass of `Skill(troubleshooting)` §Stuck, then `AskUserQuestion`". | **Reuse verbatim** in factual warning text. Zero always-loaded doctrine edits (keeps 0% budget ratchet in `.claude/scripts/lib/budget-snapshot.json`). |
| Hook stdin + run-log | `.claude/hooks/lib/hook-stdin.ts`, `.claude/hooks/lib/run-log.ts:72-112` | Reads stdin; records `ms`, `exit`, `outcome`, `out`, and `noteRun(...)` fields to `~/.claude/learned/hook-runs/YYYY-MM.jsonl`. | **Reuse** `readHookStdin()` and `noteRun({ loopCount, loopTool })` on fire. |
| Log path & bounded append | `.claude/hooks/lib/paths.ts:32-36`, `.claude/hooks/instructions-loaded.ts:56-64` | `learnedLog()` resolves gitignored `.claude/learned/`; `appendLog()` trims at 1 MB. | **Reuse ONLY on trigger** (not on the hot path: `learnedLog()` runs `spawnSync("git", ["check-ignore", ...])` at `paths.ts:23`). |
| Pending-note staging | `.claude/hooks/prompt-router.ts` (`routerNoteFile`, `takeRouterNote`), `.claude/hooks/native-hook.ts:74-94,151-165` | Stages per-session notes under `$TMPDIR/poneglyph-*/` for delivery on next `PreToolUse` (Grok) or `PreInvocation` (`agy`). | **Reuse pattern** under `$TMPDIR/poneglyph-loop-guard/`. |
| `turn-nudges.ts` | `.claude/hooks/turn-nudges.ts:1-203` | `PostToolUse` + `UserPromptSubmit` reminders via 1 MB transcript tail (`turn-nudges.ts:172`), Claude-only, skips subagents (`turn-nudges.ts:169`). | **Do NOT extend** (Design A rejected below). |
| `compliance.ts` `C-RETRY` | `.claude/scripts/compliance.ts:101-106` | Grades `>=3` errors with 80-char digit-folded prefix. | **Do NOT use as outcome metric**: 13/23 recent failures were 80-char truncation collisions and 5/23 were denials (Section 6). |
| Claude Code native hook types | `plugins/robin/.claude-plugin/types/claude-code/index.d.ts:1374-1375,7859-7884` | Exposes `PostToolUseFailure` (`tool_name`, `tool_input`, `tool_use_id`, `error`, `is_interrupt`, returns `additionalContext`). | **Use natively** on Claude Code. |
| Existing mods (`plugins/*`) | `plugins/robin`, `log-pose`, `hud`, `workboard`, `dock`, `vista`, `courier`, `courier-voice` | Claude-only UI/routing/workboard mods; none track tool failure loops. | No overlap; build as portable hook (user decision 2026-11-05). |

### Live Claude Code 2.1.341 probe (2026-12-10)

Executed disposable `claude -p --model haiku --settings "$TMPDIR/probe-settings.json" --setting-sources "" --no-session-persistence` with a logger on `PreToolUse`, `PostToolUse`, and `PostToolUseFailure`:

| Probe case | Events fired | Verified payload details |
|---|---|---|
| Failing `Bash` (`sh -c 'echo PROBE_STDOUT_OK; echo PROBE_STDERR_BOOM >&2; exit 2'`) | `PreToolUse` → **`PostToolUseFailure`** (`PostToolUse` did **not** fire) | `error: "Exit code 2\nPROBE_STDOUT_OK\nPROBE_STDERR_BOOM"` (**includes both stdout and stderr**), `is_interrupt: false`, and **`prompt_id`** present (enables turn-scoping on Claude with **zero** `UserPromptSubmit` hook!). |
| `PreToolUse` hook denial (`permissionDecision: "deny"`) | `PreToolUse` only | **Neither** `PostToolUseFailure` nor `PostToolUse` fired. |
| `permissions.deny` (`Read(./.env)`) | **None** (0 events) | Blocked before hooks run; **neither** `PreToolUse`, `PostToolUse`, nor `PostToolUseFailure` fired. |

### Design decision: A (extend `turn-nudges.ts`) vs B (dedicated thin hook + small state file)

**Primary reason Design A is rejected**: **`PostToolUse` does not fire on tool failures in Claude Code** — NOT the 1.4 ms `readTail` parse cost.
- Empirical proof from `~/.claude/learned/hook-runs/2026-12.jsonl`: in the initial 36-session audit, **188 of 188** `is_error=true` failures did not fire `PostToolUse` (the 21 within ±3 s were adjacent successful calls of the same tool; across all 79 Dec-2026 sessions with `hook-runs`, 497/498 isolated failures had 0 `PostToolUse` events within 1 s, and the live Claude Code 2.1.341 probe above directly confirmed failing `Bash` fires `PostToolUseFailure` and zero `PostToolUse`).
- Secondary reasons against Design A: `turn-nudges.ts:169` skips all subagents (`if (payload.agent_id) return null;`, where error rate is 3× higher: 8.4% vs 2.8%), `turn-nudges.ts` parses Claude JSONL transcripts (`.claude/rules/paths/hooks.md:10` forbids parsing other hosts' transcripts), and `turn-nudges.ts:197` runs `learnedLog()` (`git check-ignore`) unconditionally on every invocation.

**Measured latency baseline** (`bun .claude/plans/048-loop-guard/bench-hooks.ts --native-hook /Users/oriol/Desktop/Bjumper/PERSONAL/REPO/poneglyph/.claude/hooks/native-hook.ts`):

| Measurement | Runs | Mean | p50 | p95 | p99 |
|---|---:|---:|---:|---:|---:|
| Prod `claude:turn-nudges.ts:PostToolUse` (`hook-runs`) | 110,977 | 86.3 ms | 36.3 ms | 289.1 ms | 985.3 ms |
| Prod `claude:bash-output-shaper.ts:PreToolUse` (`hook-runs`) | 73,940 | 43.8 ms | 25.1 ms | 112.5 ms | 345.8 ms |
| Prod `codex:native-hook.ts:PreToolUse` (`hook-runs`) | 408 | 23.8 ms | 22.6 ms | 38.0 ms | 63.1 ms |
| Prod `agy:native-hook.ts:PreToolUse` (`hook-runs`) | 434 | 18.1 ms | 16.8 ms | 26.4 ms | 34.0 ms |
| Local `bun -e ''` (Bun process floor) | 20 | 3.9 ms | 3.9 ms | 4.2 ms | — |
| Local `bun turn-nudges.ts` (1 MB tail / small) | 15 | 24.0 / 21.6 ms | 23.9 / 21.2 ms | 24.9 / 28.9 ms | — |
| Local `native-hook.ts` no-op (Codex / Grok / `agy`) | 20 | 17.7 / 17.7 / 19.2 ms | 17.5 / 17.6 / 18.5 ms | 18.9 / 19.0 / 25.3 ms | — |
| Local **thin standalone `loop-guard.ts`** no-op (Codex / Grok / `agy`) | 20 | **13.5 / 13.2 / 12.9 ms** | **13.4 / 13.1 / 12.8 ms** | **15.0 / 14.0 / 13.9 ms** | — |
| Local thin standalone `loop-guard.ts` error path (`agy`) | 20 | 18.4 ms | 18.3 ms | 22.3 ms | — |
| In-process `readTail(1MB)` vs append-only JSONL append+read | 30 | 1.42 vs 1.84 ms | 1.36 vs 1.26 ms | 1.70 vs 4.61 ms | — |

**Decision: Choose Design B with a thin standalone `loop-guard.ts` entrypoint for `PostToolUseFailure` / `PostToolUse`.**
- On **Claude Code**, registering `loop-guard.ts` ONLY on `PostToolUseFailure` (turn-scoped via `prompt_id`) adds **0 ms** to the 97.2% of main tool calls that succeed and **0 ms** to `UserPromptSubmit`.
- On **Codex, Grok Build, and Antigravity**, wiring `PostToolUse` directly to `loop-guard.ts --host <host> --event PostToolUse` avoids `native-hook.ts:8-14`'s six heavy static module imports (~140 KB TS), saving **4.2–6.3 ms (~24–33%) on every single tool call**. `native-hook.ts` only imports the tiny note-pop/reset/pre-bash helpers from `lib/loop-guard.ts` for events it already handles (`PreToolUse`, `UserPromptSubmit`, `PreInvocation`, `pre_bash`).

**Should this piece be built?**
**Yes, conditionally — with a strict 30-day removal gate.** Real strict non-deny repeats are infrequent (**3 turns / 982 turns** at `>=2`, **0** at `>=3` in the last 30 days; **17** at `>=2` and **9** `Bash` same-error debugging cycles across 4,036 transcripts), so the guard is only justified because Design B costs **0 ms on 97.2% of Claude tool calls** and ~13 ms on no-op native `PostToolUse`, with ~180 LOC and zero model calls. If it fires on **0 real loops in 30 days** (or >30% false positives), we remove it cleanly (Section 6).

## 3. Host table

All five hosts share `.claude/hooks/lib/loop-guard.ts`, adapted to each host's exact event surface and error fidelity:

| Host | Support | What the guard does & per-call cost | Reason & proof |
|---|---|---|---|
| **Claude Code** | **Native** | `PostToolUseFailure` → `loop-guard.ts` (all tools, main + subagents). Turn-scoped natively via `prompt_id` (no `UserPromptSubmit` hook needed). Strict `(tool, input, 8KB normErr)`: warn **once** at 2, escalate **once** at 3, silent at `>=4`. Shell debugging cycle (`Bash`, same `8KB normErr` across varying commands): warn **once** at 3. Ignores `is_interrupt: true`. Non-blocking `additionalContext`. **Cost**: 0 ms on successes; ~18 ms on the 2.8% main / 8.4% subagent calls that fail. | Live probe on Claude Code 2.1.341 (2026-12-10) + `plugins/robin/.claude-plugin/types/claude-code/index.d.ts:1375,7859-7871`: `PostToolUseFailure` carries `tool_name`, `tool_input`, `error` (including Bash stdout+stderr), `is_interrupt`, `prompt_id`, `agent_id?`, and returns `hookSpecificOutput.additionalContext`. `PostToolUse` does not fire on failures; `PreToolUse` denials and `permissions.deny` do not fire `PostToolUseFailure`. |
| **Codex** | **Native** | `PostToolUse` → thin `loop-guard.ts --host codex --event PostToolUse` (returns `hookSpecificOutput.additionalContext` when `tool_response` carries a failure signal; same strict 2/3 + shell-cycle 3 rules when error text is rich, or edit-reset + threshold 3 if error text is exit-code-only). `UserPromptSubmit` in `native-hook.ts` calls `resetLoopState("codex", session)`. Needs `/hooks` trust. **Cost**: ~13.4 ms p50 no-op (~4.1 ms cheaper than `native-hook.ts`). | `.claude/scripts/lib/native-hooks.ts:32-44`, `.claude/docs/harness-adapters.md:74-76`, Codex hooks docs (2026-12-10). Exact `tool_response` error fields on failed `exec_command` are `[unverified]` live until probed in a trusted Codex session; `extractNativeError()` inspects `error`, `is_error`, `exit_code`/`exitCode`, and `Exit code N` defensively. |
| **Grok Build** | **Fallback** (two-stage) | `PostToolUse` → thin `loop-guard.ts --host grok --event PostToolUse` records failures and stages a warning via `stageLoopNote("grok", session, warning)`. Next `PreToolUse` in `native-hook.ts` pops it via `takeLoopNote("grok", session)` and delivers it in `additionalContext` (alongside any router note). `UserPromptSubmit` calls `resetLoopState("grok", session)`. **Cost**: ~13.1 ms p50 no-op on `PostToolUse`; 0 extra spawns on `PreToolUse`/`UserPromptSubmit`. | `.claude/docs/harness-adapters.md:78-81` (only `PreToolUse` `additionalContext` reaches Grok's model; `UserPromptSubmit`/`Stop` stdout is dropped) + `.claude/hooks/native-hook.ts:74-94` (same staging pattern as `prompt-router`). Live Grok `PostToolUse` firing & `toolResponse` error fields are `[unverified]` until probed. |
| **Antigravity (`agy` 1.5.26)** | **Fallback** (two-stage, errorless mode) | `PostToolUse` (`matcher: "*"`) → thin `loop-guard.ts --host agy --event PostToolUse`. Because `agy` passes only `error: "exit status 1"` (no stderr), **resets failure state whenever a successful edit tool runs** (`edit_file`, `write_file`, `replace_file_content`, `multi_replace_file_content`) and stages a warning **once at count 3** (`stageLoopNote("agy", session, warning)`). Next `PreInvocation` in `native-hook.ts` pops it via `takeLoopNote("agy", session)` into `injectSteps`, and resets state on a new `lastUserInput`. **Cost**: ~12.8 ms p50 no-op (~5.7 ms cheaper than `native-hook.ts`); 0 extra spawns on `PreInvocation`. | `/Users/oriol/.gemini/antigravity-cli/builtin/skills/agy-customizations/docs/hooks.md:252-286,318-394,476` + `.claude/docs/harness-adapters.md:104-114`: `PostToolUse` carries `toolCall: {id, name, args}` and `error?: "exit status 1"` (no stdout/stderr; output only accepts `{}` or `overwriteResult`); `PreInvocation` delivers `injectSteps`; `PreToolUse` denies only via `{"decision":"deny"}`. Edit-reset + threshold 3 cuts simulated FP from 88–100% to **0%**. |
| **FreeHand (`0.1.3`)** | **Fallback** (`pre_bash`-only consecutive guard) | Only `pre_bash` acts (blocks on exit 2 + stderr; `post_bash`/`post_turn`/`on_session_start` discard output, and `pre_bash` carries only `{event, session, cwd, command}` with no exit status, stderr, or edits). Inside existing `native-hook.ts --host freehand --event pre_bash`, after `shellVerdict` allows the command, `recordFreehandPreBash(session, command, cwd)` tracks consecutive identical non-polling commands (skipping `git status|diff|log|branch`, `ls`, `ps`, `sleep`, `pwd`, `date`, `echo`). On the **4th consecutive** identical command within 2 minutes, exits 2 **once** with a factual stderr warning; records the warn so a 5th attempt passes (never permanently traps a legitimate rerun). **Cost**: 0 extra process spawns (rides existing `pre_bash`). | `.claude/docs/harness-adapters.md:104-114`, `.claude/scripts/lib/agents-md-host.ts:116-143`, `.claude/hooks/native-hook.ts:171-177`, `.claude/hooks/__tests__/native-hook.test.ts:188,224-234`. Simulated across 4,036 transcripts: non-polling consecutive `Bash >= 4` fires only **10 times** (3 with `>=2` errors), vs 13 at `>=3`. `ponytail: cannot verify error equality on FreeHand 0.1.3 because only pre_bash acts and receives no exit status/stderr; upgrade trigger = FreeHand passes exit code/stderr to post_bash.` |

## 4. Design: files to create or change, in build order

### Core contract (`.claude/hooks/lib/loop-guard.ts`)

1. **Types & settled API signatures** (used identically by `loop-guard.ts`, `native-hook.ts`, and tests):
   ```ts
   export type LoopHost = "claude" | "codex" | "grok" | "agy" | "freehand";
   export interface FailureInput {
     host: LoopHost;
     session: string;
     agentId?: string;
     promptId?: string;        // Claude Code passes prompt_id; scopes state per turn natively
     toolName: string;
     toolInput: unknown;
     error: string;
     isInterrupt?: boolean;
     errorless?: boolean;      // true when error has only an exit status ("exit status 1") with no stderr
     cwd?: unknown;
     now?: number;
     stateDir?: string;
   }
   export interface LoopVerdict {
     warning: string | null;   // non-null ONLY on count === 2 (warn) or count === 3 (escalate); null at 1 and >=4
     count: number;
     kind: "strict" | "shell-cycle" | "errorless" | null;
   }

   export function normalizeError(raw: string): string;
   export function stableStringify(value: unknown): string;
   export function extractNativeError(host: "codex" | "grok", payload: Record<string, unknown>): { error: string; errorless: boolean } | null;
   export function recordFailure(input: FailureInput): LoopVerdict;
   export function recordEditReset(host: LoopHost, session: string, stateDir?: string): void;
   export function recordFreehandPreBash(session: string, command: string, cwd?: unknown, now?: number, stateDir?: string): string | null;
   export function stageLoopNote(host: LoopHost, session: string, warning: string, stateDir?: string): void;
   export function takeLoopNote(host: LoopHost, session: string, stateDir?: string): string | null;
   export function resetLoopState(host: LoopHost, session: string, stateDir?: string): void;
   ```
2. **Full-error normalization (8 KB cap, status codes preserved)**:
   - Cap input and error at **`MAX_BYTES = 8 * 1024`** before hashing (never truncate at 160 chars).
   - `normalizeError(raw)`: strip ANSI escapes, ISO timestamps, UUIDs, `0x...` hex addresses, durations/sizes (`123ms`, `1.2s`, `4kb`), and `:line:col` / `line N` locations; fold remaining numbers to `#` **except** `exit code N` / `exit status N` and **3-digit HTTP/status codes (`100`–`599`)**. Collapse whitespace and trim.
   - `inputHash = sha256(toolName + "\0" + stableStringify(toolInput).slice(0, 8192)).slice(0, 16)`
   - `errorHash = sha256(normalizeError(error)).slice(0, 16)`
   - `strictKey = `${inputHash}:${errorHash}``; `shellErrKey = `sh:${errorHash}`` (for shell tools `Bash`, `exec_command`, `shell`, `shell_command`, `run_shell_command`, `run_terminal_command`, `run_command`).
3. **Append-only state storage (NO in-place pruning)**:
   - Directory: `join(tmpdir(), "poneglyph-loop-guard")` (overridable via `stateDir`).
   - State file key: `sha256(`${host}:${session}:${agentId ?? "main"}:${promptId ?? "turn"}`).slice(0, 24) + ".jsonl"`.
   - Every event appends ONE `< 220 B` JSONL line via `appendFileSync` (atomic under POSIX `O_APPEND` for writes `< PIPE_BUF`, eliminating the concurrent-write race in `microsoft/TokenEconomizer#142`):
     - Failure: `{"ts":<ms>,"k":"<strictKey>","s":"<shellErrKey|''>","t":"<toolName>"}` (hashes + tool name only; zero secrets/commands/error text).
     - Reset marker (for `recordEditReset` on errorless hosts): `{"ts":<ms>,"reset":1}` (read scans only entries after the last `reset:1` within `WINDOW_MS`, so even edit resets are pure append-only!).
   - **Rotation without breaking append-only safety**: **never rewrite or truncate a live `.jsonl` file in place.** On Claude Code, each turn's `prompt_id` starts a new tiny file. On other hosts, `resetLoopState()` calls `rmSync(file, { force: true })` on new user prompts. As a safety valve for runaway turns, if `statSync(file).size > 64 * 1024`, rotate atomically with `renameSync(file, `${file}.prev`)` (in-flight concurrent appenders finish writing safely to the old inode). Opportunistic GC during reset/rotation unlinks files in `stateDir` whose `mtimeMs < now - 24 * 3600 * 1000`.
4. **Thresholds, once-per-level firing, and exact wording**:
   - Window: `WINDOW_MS = 10 * 60 * 1000` (10 minutes).
   - **Full-error hosts (Claude, Codex/Grok with stderr)**:
     - Strict `strictKey`:
       - `count === 1`: `null`.
       - `count === 2`: warn **once**: `"Loop guard: <toolName> has failed 2 times within this turn (last 10 minutes) with the same input and normalized error. Doctrine (CLAUDE.md) stops repeating the same failure after 2 attempts: run one change-of-technique pass with Skill(troubleshooting) §Stuck, or stop and ask the user."`
       - `count === 3`: escalate **once**: `"Loop guard: <toolName> has failed 3 times within this turn (last 10 minutes) with the same input and normalized error. Repeating this call is not making progress: stop retrying it and either switch approach or ask the user through the host's question tool."`
       - `count >= 4`: `null` (already warned at 2 and escalated at 3; do not spam).
     - Shell debugging cycle `shellErrKey` (only when strict did not emit and `!errorless`):
       - `shellCount === 3`: warn **once**: `"Loop guard: <toolName> has hit the same normalized error 3 times within this turn (last 10 minutes) across retries or edits. Changes so far have not altered the failure: run one change-of-technique pass with Skill(troubleshooting) §Stuck or ask the user."`
       - All other counts: `null`.
   - **Errorless host mode (`agy`, or Codex/Grok if error text matches only `/^exit (?:code|status) \d+$/i`)**:
     - Counts entries after the last `{"reset":1}` marker (appended by `recordEditReset` on successful edit tools).
     - `count === 3`: warn **once**: `"Loop guard: <toolName> has exited with the same failure status 3 times within this turn since the last edit. Change approach or inspect the underlying error before retrying the same call."`
     - All other counts: `null`.
   - **FreeHand `pre_bash` mode (`recordFreehandPreBash`)**:
     - Appends `{"ts":<ms>,"c":"<cmdHash>","w":0|1}` (2-minute window `FREEHAND_WINDOW_MS = 2 * 60 * 1000`).
     - Skips read/status/polling commands (`git status|diff|log|branch`, `ls`, `ps`, `sleep`, `pwd`, `date`, `echo`).
     - If the trailing consecutive run of the same `cmdHash` within 2 minutes reaches **4** and none of those 4 entries has `w:1`: appends `w:1` and returns the stderr reason (causing `native-hook.ts` to exit 2 **once**). The 5th consecutive call sees `w:1` already emitted and passes (exit 0).
5. **Telemetry & logging (on fire ONLY)**:
   - Call `noteRun({ loopCount: verdict.count, loopTool: toolName })` (via `run-log.ts:72`, one settled shape everywhere).
   - Append `<ISO> <host> <session> <agentId|main> <toolName> <kind> count=<N>` to `learnedLog(cwd, "loop-guard.log")` via `appendLog()`. Never log raw commands, inputs, or error bodies.

### Build order (files owned by this branch)

| Step | File | Action | Purpose |
|---|---|---|---|
| 1 | `.claude/hooks/lib/loop-guard.ts` | Create | Pure normalizers (8 KB, 3-digit status preserved), stable hashing, append-only JSONL state store (atomic rename rotation, zero in-place pruning), `recordFailure`, `recordEditReset`, `recordFreehandPreBash`, `stageLoopNote`, `takeLoopNote`, `resetLoopState`, `extractNativeError`. |
| 2 | `.claude/hooks/loop-guard.ts` | Create | Thin standalone CLI entrypoint (`#!/usr/bin/env bun`): handles Claude `PostToolUseFailure` (no `--host` arg) and native `--host codex\|grok\|agy --event PostToolUse` directly with zero heavy imports (~13 ms no-op). Fail-open (`process.exit(0)` on any error). |
| 3 | `.claude/scripts/loop-scan.ts` | Create (promote from `.claude/plans/048-loop-guard/scan-loops.ts`) | Committed outcome-metric scanner (`bun .claude/scripts/loop-scan.ts [--days 30]`) measuring strict non-deny repeat rate and Bash debugging cycles per 1,000 turns. |
| 4 | `.claude/hooks/__tests__/loop-guard.test.ts` | Create | Comprehensive unit, fixture, concurrency, rotation, CLI, and multi-host adapter tests (Section 7). |
| 5 | Shared-file patches (Section 5) | Hand to Lead | Apply real unified diffs to `.claude/settings.global.json`, `.claude/scripts/lib/native-hooks.ts`, `.claude/scripts/lib/agents-md-host.ts`, `.claude/hooks/native-hook.ts`, `.claude/docs/harness-adapters.md`, and `.claude/rules/paths/hooks.md`. |

## 5. Shared-file patches

No changes required to `CLAUDE.md`, `AGENTS.md`, `.claude/docs/system-inventory.md`, `.claude/skills/agent-routing/**`, `.claude/scripts/sync-*.ts`, `.claude/scripts/lib/hosts.ts`, `package.json`, or lock files.

All diffs below are real unified diffs against `/Users/oriol/Desktop/Bjumper/PERSONAL/REPO/poneglyph` (main checkout copy as of 2026-12-10).

### 5.1 `.claude/settings.global.json`

```diff
--- a/.claude/settings.global.json
+++ b/.claude/settings.global.json
@@ -192,6 +192,17 @@
         ]
       }
     ],
+    "PostToolUseFailure": [
+      {
+        "hooks": [
+          {
+            "type": "command",
+            "command": "bun \"$HOME/.claude/hooks/loop-guard.ts\"",
+            "timeout": 5
+          }
+        ]
+      }
+    ],
     "SubagentStop": [
       {
         "matcher": "prompt-router",
```

### 5.2 `.claude/scripts/lib/native-hooks.ts`

```diff
--- a/.claude/scripts/lib/native-hooks.ts
+++ b/.claude/scripts/lib/native-hooks.ts
@@ -26,18 +26,29 @@ export function hookCommand(host: NativeHost, coreRoot: string, event: string):
   return `bun "${script}" --host ${host} --event ${event}`;
 }
 
+/** Thin standalone PostToolUse loop-guard command (avoids native-hook.ts module load on every tool call). */
+export function loopGuardCommand(host: NativeHost, coreRoot: string, event: string): string {
+  const script = path.resolve(coreRoot, ".claude/hooks/loop-guard.ts").replaceAll("\\", "/");
+  if (/["`$%!\r\n]/.test(script)) throw new Error("Installation path cannot be safely quoted for a hook command.");
+  return `bun "${script}" --host ${host} --event ${event}`;
+}
+
 /** A command another checkout's or version's native hook installed. */
-export const NATIVE_HOOK_COMMAND = /[\\/]native-hook\.ts["']?\s+--host\s/;
+export const NATIVE_HOOK_COMMAND = /[\\/](?:native-hook|loop-guard)\.ts["']?\s+--host\s/;
 
 export function nativeHookConfig(host: NativeHost, coreRoot: string): RecordValue {
   const entry = (event: string, matcher?: string) => ({
     ...(matcher ? { matcher } : {}),
     hooks: [{ type: "command", command: hookCommand(host, coreRoot, event), timeout: 10 }],
   });
+  const postLoop = {
+    hooks: [{ type: "command", command: loopGuardCommand(host, coreRoot, "PostToolUse"), timeout: 5 }],
+  };
   return { hooks: {
     // Every tool: the shell judge and the design note pick their tools; the router note
     // (started on UserPromptSubmit) rides the first tool call of the turn.
     PreToolUse: [entry("PreToolUse")],
+    PostToolUse: [postLoop],
     UserPromptSubmit: [entry("UserPromptSubmit")],
     ...(host === "codex" ? { Stop: [entry("Stop")] } : {}),
   } };
```

### 5.3 `.claude/scripts/lib/agents-md-host.ts`

```diff
--- a/.claude/scripts/lib/agents-md-host.ts
+++ b/.claude/scripts/lib/agents-md-host.ts
@@ -8,7 +8,7 @@ import { parseArgs } from "node:util";
 import type { NativeHost } from "../../hooks/native-hook";
 import { frontmatter } from "./skill-metadata";
 import { buildCodexLinks, type CodexLink, createLink, generatedContent, linkStatus, removeStaleSkillLinks } from "../sync-codex";
-import { hookCommand, NATIVE_HOOK_COMMAND, replaceWithBackup } from "./native-hooks";
+import { hookCommand, loopGuardCommand, NATIVE_HOOK_COMMAND, replaceWithBackup } from "./native-hooks";
 
 type Json = Record<string, unknown>;
 export type HookPlan = { status: "linked" | "missing" | "stale"; content: string };
@@ -99,14 +99,16 @@ export const AGY: AgentsHost = {
   hookFile: (h) => path.join(h, ".gemini", "config", "hooks.json"),
   mergeHooks: (existing, root) => {
     const handler = (event: string) => ({ type: "command", command: hookCommand("agy", root, event), timeout: 10 });
-    const ours = new Set(["PreToolUse", "PreInvocation"].map((e) => hookCommand("agy", root, e)));
+    const postHandler = { type: "command", command: loopGuardCommand("agy", root, "PostToolUse"), timeout: 5 };
+    const ours = new Set([...["PreToolUse", "PreInvocation"].map((e) => hookCommand("agy", root, e)), postHandler.command]);
     for (const command of commandsIn(existing?.poneglyph)) {
       if (NATIVE_HOOK_COMMAND.test(command) && !ours.has(command)) throw new Error("A different Poneglyph native hook is installed; review its source before replacing it.");
     }
     return {
       ...(existing ?? {}),
       poneglyph: {
         PreToolUse: [{ matcher: "run_command", hooks: [handler("PreToolUse")] }],
+        PostToolUse: [{ matcher: "*", hooks: [postHandler] }],
         PreInvocation: [handler("PreInvocation")],
       },
     };
```

### 5.4 `.claude/hooks/native-hook.ts`

```diff
--- a/.claude/hooks/native-hook.ts
+++ b/.claude/hooks/native-hook.ts
@@ -12,6 +12,7 @@ import { noteOnce, noteOutput } from "./design-file-hint";
 import { readHookStdin } from "./lib/hook-stdin";
 import { ROUTER_PENDING_LINE, routablePrompt, routerNoteFile, routerTurnFile, takeRouterNote } from "./prompt-router";
 import { BYPASS_REASON, hookBypasses, judge, recursiveRemoval, remoteActions } from "./lib/remote-git";
+import { recordFreehandPreBash, resetLoopState, takeLoopNote } from "./lib/loop-guard";
 
 export type NativeHost = "codex" | "grok" | "agy" | "freehand";
 type Payload = Record<string, unknown>;
@@ -87,10 +88,11 @@ function startRouter(host: NativeHost, payload: Payload, routable: boolean): voi
 // The router note and another note (the Codex design-file note) share one context field.
 function withRouterNote(host: NativeHost, payload: Payload, output: HookOutput | null): HookOutput | null {
   const session = sessionOf(payload);
-  const note = session ? takeRouterNote(session) : null;
-  if (!note) return output;
+  const notes = [session ? takeRouterNote(session) : null, session ? takeLoopNote(host, session) : null].filter(Boolean);
+  if (!notes.length) return output;
   const other = output?.hookSpecificOutput?.additionalContext;
-  return { hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: other ? `${other}\n\n${note}` : note } };
+  const joined = notes.join("\n\n");
+  return { hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: other ? `${other}\n\n${joined}` : joined } };
 }
 
 function object(value: unknown): Payload {
@@ -152,9 +154,10 @@ async function handleAgy(event: string, payload: Payload): Promise<HookOutput |
   const mark = createHash("sha256").update(`${session}\n${prompt}`).digest("hex");
   let last: string | null = null;
   try { last = readFileSync(turnFile, "utf8"); } catch { /* first turn */ }
-  if (last === mark) return injected([takeRouterNote(session) ?? ""]);
+  if (last === mark) return injected([takeRouterNote(session) ?? "", takeLoopNote("agy", session) ?? ""]);
   mkdirSync(dirname(turnFile), { recursive: true });
   writeFileSync(turnFile, mark);
+  resetLoopState("agy", session);
   const routerPayload = { prompt, session_id: session, cwd: payload.cwd };
   const routable = routablePrompt(JSON.stringify(routerPayload), process.env, process.platform, "agy") !== null;
   startRouter("agy", routerPayload, routable);
@@ -173,7 +176,10 @@ export async function handleNativeHook(host: NativeHost, event: string, input: u
     if (event !== "pre_bash") return null;
     if (typeof payload.command !== "string") throw new Error("Expected a shell command string.");
     const reason = await shellVerdict("freehand", payload.command, null);
-    return reason ? { decision: "deny", reason } : null;
+    if (reason) return { decision: "deny", reason };
+    const session = typeof payload.session === "string" && payload.session ? payload.session : "default";
+    const loopReason = recordFreehandPreBash(session, payload.command, payload.cwd);
+    return loopReason ? { decision: "deny", reason: loopReason } : null;
   }
   if (event === "PreToolUse") {
     const tool = host === "grok" ? payload.toolName : payload.tool_name;
@@ -192,6 +198,10 @@ export async function handleNativeHook(host: NativeHost, event: string, input: u
     };
   }
   const routable = event === "UserPromptSubmit" && routablePrompt(JSON.stringify(payload), process.env, process.platform, host) !== null;
-  if (event === "UserPromptSubmit") startRouter(host, payload, routable);
+  if (event === "UserPromptSubmit") {
+    const session = sessionOf(payload);
+    if (session) resetLoopState(host, session);
+    startRouter(host, payload, routable);
+  }
   // Grok takes no UserPromptSubmit or Stop context. Routing and review use the shared runtime rule.
   if (host === "grok") return null;
```

### 5.5 `.claude/docs/harness-adapters.md`

```diff
--- a/.claude/docs/harness-adapters.md
+++ b/.claude/docs/harness-adapters.md
@@ -65,6 +65,7 @@ secret detection.
 | Instruction-load telemetry | InstructionsLoaded | No equivalent installed | No equivalent installed |
 | Design-file note | PreToolUse context on the first UI-file contact per session (edit tools, or a UI path in a Bash command); never blocks | Native PreToolUse context on `apply_patch` (paths from `*** Add File:` / `*** Update File:`); needs `/hooks` trust | Not wired |
 | Turn reminders (router answer, es-ES note, `harness-config`, question tool) | PostToolUse and UserPromptSubmit context from `turn-nudges.ts`; never blocks | Not wired; duties stay in the doctrine | Not wired; duties stay in the doctrine |
+| Loop guard (repeated failures & shell debugging cycles) | PostToolUseFailure `additionalContext` from `loop-guard.ts` (main + subagents; turn-scoped via `prompt_id`, 0 ms on successes); never blocks | Thin PostToolUse `loop-guard.ts` `additionalContext` on error; UserPromptSubmit resets; needs `/hooks` trust (error shape `[unverified]` live) | Thin PostToolUse `loop-guard.ts` stages warning on error; next PreToolUse delivers `additionalContext`; UserPromptSubmit resets (error shape `[unverified]` live) |
 | Git-intent transcript warning | Existing Claude parser | No guessed transcript parser; shared approval doctrine | No guessed transcript parser; shared approval doctrine |
 
 The headless guard covers its existing command patterns. It does not prove
@@ -108,6 +109,7 @@ remote git without the user's order.
 | Remote git | Allowed when `lastUserInput` (the user's message) asks for it | Always denied: no user message reaches hooks |
 | Prompt router | PreInvocation: a new message starts it; a later call of the turn takes the note through `injectSteps` | None: its other events drop their output |
 | Secret heuristic | Injected into the model at the next message's first PreInvocation | Explicit review command |
+| Loop guard | Thin PostToolUse (`*`) `loop-guard.ts` records `error` (`exit status N`), resets on successful edits, and stages a warning once at 3; next PreInvocation delivers via `injectSteps`; new message resets | `pre_bash` soft one-shot block (exit 2 + stderr) on the 4th consecutive identical non-polling command within 2 min (5th allowed); no error/stderr visibility |
 
 Probed on agy 1.5.26: a hook's non-zero exit does not block, and Stop's `systemMessage` is not
 shown. On FreeHand 0.1.3 (source read): `on_session_start`, `post_bash` and `post_turn`
```

### 5.6 `.claude/rules/paths/hooks.md`

```diff
--- a/.claude/rules/paths/hooks.md
+++ b/.claude/rules/paths/hooks.md
@@ -32,4 +32,5 @@ Hook logs (`learnedLog()`) live in `<project>/.claude/learned/` only when the pr
 |-------|------|-------------|--------------------|
 | PreToolUse | Before tool | Unreliable (#6305) | Seven handlers in settings and one in an agent's frontmatter, all silent unless they fire; the first four match `Bash`. (1) `headless-model-gate.ts`, denies a `claude -p`/`--print` without `--model`, or with a Fable/Opus model (`--model`/`--fallback-model`) and no `--allow-expensive`, and a repo headless script (`evals/run.ts`, `compare.ts`, `probe-activation.ts`) with an expensive `--model`; the braces are `scripts/lib/headless.ts`. Cause: one day ran 82 headless sessions, 44 Opus + 29 Fable. (2) `bash-output-shaper.ts`, **deny** a `cat`/`sed -n` on a file >12 KB (Read with offset/limit, or Grep), **rewrite** an unbounded `git log` → `--oneline -n 30` and `ls -R`/`find`/`tree` → their first 200 lines via `updatedInput`, keeping the listing's exit code (pipefail, with the rest drained so a long listing never reports SIGPIPE's 141); never touches tests, `git diff`, piped or redirected commands, or a line ending `# raw`. Cause: tool output was 56 % of context over 14 days, `cat` its heaviest file family. Under `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1` it never rewrites (Code Mode in auto mode refuses a script whose calls a hook rewrites); a deny still applies. (3) `remote-git-gate.ts` (also matches `PowerShell` and `Monitor`; a second entry, `Write\|Edit\|MultiEdit` without `onFailure` so it fails open, only for the grant rule below), denies `git push`, `gh pr create` and `gh pr merge` (a merge through `gh api` too) unless this turn asked for them: an order in the prompt (accents, clitics and dictation folded), a reply that opens with assent to an offer of the action, or an `AskUserQuestion` answer that names it (a label of action words, or assent with the action right after it, unless what follows or a parenthesis puts it off, refuses it or ties it to a condition: «Sí, push ahora» asks, «Sí, en una PR aparte» does not). A PR ask covers its push and a merge ask its PR; a force push always needs the words. Quoted, pasted and question spans never count; a tag question («haz un push y luego vemos, no?») counts only through its imperative. A turn opened by the notification of a background command inherits the order and the `AskUserQuestion` answers of the human turn that launched it, only when the command exited 0 and the user typed nothing since. A value assigned in the command that a `$VAR` may run, and an alias defined in it (`-c alias.`, `git config alias.`, `gh alias set`), are read as the command they hold. Under a valid `PONEGLYPH_FACTORY` grant (`hooks/lib/factory-grant.ts`) it judges by an allowlist instead of the turn: only `git push -u origin <grant branch>` (every `origin` push URL `https://github.com/<grant repo>`) and `gh pr create --draft --head <branch> -R <repo>` pass, each as the whole command; any other form gets the exact command back, and any other destination (a `remote.origin.push` mapping or legacy remotes file included), force, merge, `gh pr ready`, `gh api` write, non-read-only `gh`, git alias, git or gh behind a command the gate does not read, shell fed on stdin or by `xargs`/`parallel`, or quoted remote text a wrapper or git setting runs is denied, each verdict one line in `<project>/.claude/learned/factory-gate.log`. Every session is denied setting, exporting or unsetting `PONEGLYPH_FACTORY` (any case, a name the shell completes, or spelled with `\x5f`/`\137`/`_` escapes), `launchctl setenv` of it, or writing it into a settings or shell start-up file; reads and the other `PONEGLYPH_` variables stay free. A guard, not a boundary: one-liners built in ways it does not read (git options that run a command, `GIT_*` variables, `${IFS}`, names built at run time), scripts the session writes and work split across calls get through; the boundary is GitHub (repo-scoped token, required review), spec D7. Every session, a subagent and a factory session included, is also denied a command that skips a git hook, whatever the turn asked: `--no-verify` (or its prefixes from `--no-veri`) on `commit`, `push`, `merge`, `pull`, `rebase`, `cherry-pick` or `am`, `git commit -n` or `--no-post-rewrite`, a `SKIP=…`, `HUSKY=0`, `HUSKY_SKIP_HOOKS=…` or `LEFTHOOK=0` that reaches one of them or a `checkout`, `switch` or `revert` (a prefix or `env` in its own statement; `export` or `$env:` in an earlier statement of the command), `core.hooksPath` set through `-c`, `--config-env` or `git config`, `pre-commit uninstall`, and a removal, move or rename (`rm`, `mv`, `del`, `Remove-Item` and their aliases) or an exec-bit-dropping `chmod` on a path under `.git/hooks`, with either slash; the user runs it himself with `!`. Not seen: an Edit that writes `hooksPath` into `.git/config`, emptying or deleting `.pre-commit-config.yaml` or a `.husky/` file (the file-tool entry fails open and reads only the grant), `-n` on a command other than `commit`, a shorter prefix such as `git am --no-v`, a hook file emptied through a redirection, and an off switch exported in an earlier call; an `unset` after the export is not read, so that command stays denied. Known loose reads of an ask: an order inside a reported or conditional sentence («te dije haz push», «si fallan los tests, haz push») counts as an order, and so does an assent whose next word names the action for another reason («Sí, merge es peligroso»). Contract: `docs/factory-mode.md`. Fails closed on its own errors; logic in `hooks/lib/remote-git.ts`. (4) `design-file-hint.ts` (matcher `Edit\|Write\|MultiEdit\|Bash`), on the first contact with a UI file (`.html .css .scss .tsx .jsx .vue .svelte`) in a session, either an edit tool's `file_path` or a path token in a Bash command (search filters such as `--include=*.tsx` or `-name '*.vue'` are patterns, not files) (headless agents edit with `sed -i` or a heredoc, and a read counts too), adds a factual `additionalContext` note: the design file in use, or none found plus how the extraction offer reaches the user (the host's question tool); never blocks. One line in `<project>/.claude/learned/design-file-hints.log` is both the log and the once-per-session marker; the project is `CLAUDE_PROJECT_DIR`, because the payload `cwd` follows the agent's `cd`. Codex gets the same note through `native-hook.ts` on `apply_patch`; Grok is not wired. Cause: skill text alone never produced the offer, because the skill and its reference often do not load. (5) `router/agent-hooks.ts` (matcher `Agent`), when the main model launches the `prompt-router` subagent, rewrites its task via `updatedInput`: the project's catalog skills its agent file lacks (usually none), the task in `<prompt>`, then the `<past>` memory. Any Agent task that runs on Haiku (call `model`, then the agent file, then `CLAUDE_CODE_SUBAGENT_MODEL`, which Explore and Plan ignore: they inherit the parent's model), the router's included, gets the Haiku budget line from `lib/haiku-budget.ts` appended (work in cycles: it announces compaction near 90k, measured below at 87k; 10k of headroom for untrimmed tool results, Reads in batches, keep using tools after a compaction, final answer under 5k tokens). A task on Sonnet gets its own line: compaction near 167k (`modelSettings["claude-sonnet-5-5"].autoCompactWindow` = 200k, no price step but every step re-reads the context), Grep before Read, short output, the same answer cap. A spawn that inherits the Lead's model because neither the call nor the agent file names one (forks excluded) gets an `additionalContext` note asking for `model` on the next call; never a block, and it reaches the Lead with the launch result. Cause: 27 of 352 spawns in 14 days named no model. A `critic` launch is **denied** when its brief lacks one of the three required blocks (`briefGaps`: `MODE:` starting with `plan`, `feature` or `doubt`; `GOAL:` and `ARTEFACT:` with content; a label may carry a qualifier in parentheses, `ARTEFACT (working tree):`), before the transcript is read. Cause: 26 of 119 briefs in a week were free-form, the kind that tells the critic what to check. A valid one loses any `model`/`effort` the call passes and gets `USER-PROMPTS` appended via `updatedInput` (`userPromptsBlock`: what the user typed, in order, human prompts from `parseEvents` and `AskUserQuestion` answers with the note typed beside the option from `lib/transcript.ts` `questionAnswers`, the reader `remote-git.ts` shares (it reads the answers, never the notes); the first entry and the last four, 1,500 characters each, a slash command as `/name args`; about 150 ms on a 39 MB transcript), so the user's goal and decisions reach the critic from the transcript and not only from the author. It also appends `PROJECT-LESSONS` (`projectLessonsBlock`): the lesson paths each enabled plugin (`enabledPluginRoots`) declares in `critic-lessons.json` at its root, with their scope; paths only, a path that is absolute, climbs out of the plugin or names no file is dropped, so the core never finds an addon by name. The glossary and user-level catalog are baked into `<config>/agents/prompt-router.md` by sync-claude, so they stay in the cached system prompt (a catalog in the task cost ~3x). Not SubagentStart: an `additionalContext` over ~10 KB reaches the agent as a 2 KB preview of a saved file, while a 60 KB task arrives whole. (6) `haiku-context-brake.ts` (matcher `Read`), inside a subagent (`agent_id`) on Haiku, reads the last request of `<main transcript stem>/subagents/agent-<id>.jsonl`; when a Read's estimate (bytes / 2 of the lines it returns) would carry the context past 90k, counting tool results not yet followed by a request (the current request may not be written yet), or the host would reject it (over 0.9 × its Read token cap, or no `limit` on a file over 256 KB), it cuts the Read's `limit` to the lines that fit via `updatedInput`, with an `additionalContext` note to continue from the next line. Only when fewer than 20 lines fit is the Read denied, with a reason asking for Grep or an answer that opens with `INCOMPLETE: context budget reached.` and ends with `Left unchecked:`. No hard stop: Haiku compacts near 87k (`modelSettings["claude-haiku-5-5"].autoCompactWindow` = 120k, which reaches subagents in sessions started after it), and compaction runs between requests, so the hook only keeps one Read from jumping past it. Log: `<project>/.claude/learned/haiku-brake.log` (`narrow`, `read`, or `miss` when the transcript is not found). Cause: Haiku bills a prompt over 100k at 5x, and 13 % of 14 days of Haiku subagent requests passed it. (7) `critic-gate.ts` (matchers `ExitPlanMode` and `Bash`; also on Stop), **deny** `ExitPlanMode` without a valid `plan` review of the `critic` agent, and **deny** a Bash call that opens a PR (`remoteActions` of `remote-git.ts`, so `gh -R o/r pr create`, `gh pr new` and nested shells count and a quoted mention does not; any other Bash command exits before the transcript is read) until the last `feature` review's brief names `ARTEFACT: <base>...<sha>`, `<base>` not HEAD-relative, with `<sha>` the commit the PR proposes (`proposedHead`: its `--head` branch, else HEAD, in the directory a leading `cd` moves to; 2 s timeout, a commit it cannot read passes with a warning), counts and is not a BLOCK (`judgePrCreate`, logged `pr`). A review also counts only when each `ASK-USER` question of its reply reached the user (`askUserUnanswered`): an `AskUserQuestion` after the delivery that the user answered (`questionAnswers`, so a prefilled one does not count) and that names it or shares two words with it, or a `| ASK-USER n | resuelta | «quote» |` row quoting three or more words the user typed or answered after the delivery. Workboard feature closes are not gated: a settings PreToolUse never fired for the mod's `mcp__workboard__progress` (about 60 closes, 0 log lines), so the Stop covers that work. Valid = the result delivered complete with `VERDICT` and a `REVIEW-ID` of that mode, run on `claude-opus-5-5` (the transcript's `resolvedModel`: `CLAUDE_CODE_SUBAGENT_MODEL_FORCE`, a mod's spawn override or a model fallback can still change it), and an answer row per finding before the next review (`answerOf`: a leading id list may share a row; a ❌ needs evidence; at the plan gate the rows in the `plan` that `ExitPlanMode` submits count too, whatever tool wrote them into the plan file (`withPlanRows`, also used by `critic-report.ts`; the host fills `plan` from the plan file before PreToolUse, and the log kind `plan:rows<N>` shows how many rows it carried; a row line already seen in a tool input or visible text before the review's delivery is an earlier review's and answers nothing, and the deny names it; a plan row with evidence replaces a visible bare ❌; an Edit, MultiEdit or Write that adds only rows to a `.claude/plans/` file is not a plan change; at Stop a `feature` review's rows must be visible text), and every plan deny asks for them there, because Leads kept the rows in thinking (f40ab327), in the plan by Edit (269e41a0), by heredoc (69a1877a) or by a python script and `sed -i` (442dde15, 5 denies) far more often than in a visible message; visible rows still count, and since rows in the message that calls `ExitPlanMode` can reach the transcript a few ms after PreToolUse starts, a plan deny is re-read once after 300 ms (logged `plan allow reread`); a plan or Stop deny asks only for the rows, not a new review, when rows alone close the gap: missing rows are checked last, after mode, model, a pending `BLOCK` recheck and, at Stop, later turns). At Stop, unreviewed edits that add up to 20 lines or fewer since the last review pass without one (logged `close skip-small`; 26 of 101 blocked turns in 14 days were that small), never past unanswered findings or a pending `BLOCK` recheck, and never when one of them is a shell write, whose size is an estimate (`sed -i` over a tree counts 5 lines). Later edits stay covered at any size until a new turn opens; only after a `BLOCK` does the fix need one more review, and never past two reviews of a mode per turn (`recheck`; at the cap the fix passes with a "Tope de revisiones" `systemMessage`); a plan edit in a later turn needs its own review, as at Stop. Cause: the 30 % allowance it replaced made answering findings trigger the next round, 36 of 41 plan reviews in a week repeated. Edits include Bash writes (`lib/critic-events.ts` `bashWriteLines`: redirections, `tee`, heredocs, `sed -i`, script writes; not `cp`/`mv`/`git checkout`; relative paths resolve against the record's `cwd` and the `cd` in force at the write; a script counts only when a path it names, quoted in its body included, is not a working note; a quoted read path or dotted string (`'os.path'`) in a script run from the repo counts too, an accepted extra review); working notes (plans, memory, `/tmp`, scratchpad, Windows `AppData/Local/Temp`) are not edits. Fails open with a `systemMessage` when the last `critic` spawn failed ("Agent type 'critic' not found": hooks reload live, agents later; or an outage) or ran off-model; a run the Lead killed does not open it, nor one cut at its `maxTurns` ("stopped at its 80-turn limit", a completed result with no `VERDICT`: 1 of 366 runs in 14 days passed 80 turns), nor does a spawn a hook denied (the refused brief of (5): a deny is stored as a failed result, so `criticUnavailable` skips it and judges the spawn before it, and a failed result never closes the answer rows of the review before it). Off in headless sessions (`lib/session-kind.ts`) unless `PONEGLYPH_CRITIC_GATE=1`, `=0` turns it off (Agentic OS sets it for a worker another agent launched), and `[critic-gate: off]` in the session's first prompt (an orchestrator's worker brief) turns it off for that session, logged as `optout`; silent in subagents; fails open on its own errors. Log: `<project>/.claude/learned/critic-gate.log`. Procedure: `dev-workflow` `references/03-critic-loop.md`. (8) `critic-bash-guard.ts`, wired only in `agents/critic.md` frontmatter (matcher `Bash`, `onFailure: block`): allows read-only git alone (`diff`, `log`, `show`, `blame`, `grep`, `--no-optional-locks status`, `merge-base`, `rev-parse`, `ls-files`, global `-C`/`--no-pager`), denies everything else: redirections, substitutions, chaining, pipes, `--output`, `--ext-diff`, `--textconv`, pager and pack options, `-c`/`-p`/`--git-dir` globals and plain `status` (it writes the index lock) |
 | PostToolUse | After tool | Unreliable (#6305) | `turn-nudges.ts` (all tools; also on UserPromptSubmit), non-blocking `additionalContext` reminders for duties turns skip mid-work, never a Stop block (a block costs a full extra model turn): the router note for this prompt (`re=` matches its first words; a message typed mid-turn, a `queued_command` attachment, is a prompt too) still has no `Router:` line; the last visible note is English-dominant (`hooks/lib/language.ts`, shared with the `esEsDetect` grader); an Edit/Write on Poneglyph config without `harness-config` loaded in the transcript tail (once per session); six read-only calls in a row with no `Explore` launched this turn (`scripts/lib/read-calls.ts`, shared with compliance rule `C-READS`; a Code Mode script's inner calls are logged as tool calls of their own, so `REPL` and `Poll` neither add to the run nor end it; a replay of 14 days fired it in 102 of 1,192 turns); on the next prompt, the previous answer closed on a text question with no `AskUserQuestion`. Silent inside subagents (`agent_id`). A turn whose note arrives after its last tool call gets no router reminder: no PostToolUse follows. Once per turn per kind; one line in `<project>/.claude/learned/turn-nudges.log` is log and marker. Reads a 1 MB tail (256 KB lost long turns). Replay of 14 days (1,180 turns): 81 English, 36 router, 19 question, 14 config. Follow rates per rule: `bun run compliance` (also a doctor row). Claude only; Codex and Grok carry the duties in the doctrine.|
+| PostToolUseFailure | After tool failure | Unreliable (#6305, `[unverified]`) | `loop-guard.ts` (all tools, main + subagents; turn-scoped via `prompt_id`, 0 ms on successes and `UserPromptSubmit`), non-blocking `additionalContext` warning when the same `(tool, stableInput_8KB, fullNormErr_8KB)` fails twice (warns once at 2, escalates once at 3, silent at `>=4`), a shell tool hits the same normalized 8 KB error 3 times across retries/edits (warns once at 3), or a tool hits one of five bounded environment constraints (`subagent-limit`, `no-such-tool`, `worktree-isolation`, `viewport-bounds`, `schema-mismatch`) 3 times across varying inputs (warns once at 3). Ignores `is_interrupt: true`; `PreToolUse` hook denials and `permissions.deny` do not fire this event (probed on CC 2.1.341). Reads no transcript; lazy-loads log helpers on fire only; keeps append-only JSONL hashes under `$TMPDIR/poneglyph-loop-guard/` (atomic rename rotation > 64 KB, never rewritten in place). Logs fires only to `<project>/.claude/learned/loop-guard.log`. Thin standalone `loop-guard.ts` also handles PostToolUse on Codex, Grok Build and Antigravity (edit-reset + threshold 3 on errorless `agy`); `native-hook.ts` handles FreeHand `pre_bash` (4th consecutive identical non-polling command soft-blocked once). Cause: 17 strict non-deny repeats (13 real), 9 Bash same-error debugging cycles and 18 bounded env-constraint loops across 4,050 transcripts (removal gate: 0 real loops after 30 days). |
 | Stop | End of turn | Reliable | `security-gate.ts`, quality gate (secret warn, dual-channel: systemMessage to user + additionalContext to the model). It scans only dirty files written this turn (mtime ≥ the prompt's timestamp; every dirty file when the prompt is outside the transcript tail), skipping files over 1 MB. Secrets channel filters type/schema RHS (`password: string;`, Zod/Django field defs) so OpenAPI-generated clients and interfaces do not cry wolf; real literals still warn. Do not add a git-discipline warn, a retired check: about 2 of 21 warns in 14 days were real, and `remote-git-gate.ts` already gates the remote actions. **Degradation canary**: the style asks every final answer to end with a line starting `ROBIN:`; the gate reads `last_assistant_message` (fallback: last text block of the turn in the transcript tail), logs `<ts> <session> ok|miss|wait <transcript KB>` to `<project>/.claude/learned/canary.log` and warns the user on a miss (systemMessage only, no model re-prompt). It stands down while the `robin` mod is enabled, installed and shown to run (`modWatchesCanary`: the plugin lookup `enabledPluginRoots` of `prompt-router.ts`, plus a `~/.cache/poneglyph/robin/*.jsonl` written in the last 7 days, so a mod that never loads leaves the hook on): the mod checks the same line in-process, draws it as a box in the chat, logs `~/.cache/poneglyph/robin/<session>.jsonl` and tells the model on the next prompt, see `plugins/robin/README.md`. `wait` is a missing line on a turn that ends waiting (a task-notification turn, or one that launched Agent/Workflow/Monitor/ScheduleWakeup or a background command): logged, never warned. Claude only: `native-hook.ts` Stop does not run it. Do not register `learning-inbox.ts`, a retired hook (4 entries in 6 weeks, half noise). Then `critic-gate.ts` (PreToolUse (7)): blocks the end of a turn that edited something, workboard or not, when the session's reviewable edits lack a valid `feature` review, reading `last_assistant_message` too (the final answer with the `| H# |` rows reaches the transcript ~100 ms after Stop); skipped in plan mode and while an agent has not delivered. A turn starts at a human prompt or at a plugin or peer message delivered while idle (`turnStarts`; the courier: without it every message re-blocked old edits); a message queued mid-turn, human or peer, does not start a turn. With `stop_hook_active` it lets the turn end and warns the user by `systemMessage` ("Cierre sin revisar"). `critic-report.ts` (findings by severity and perspective, reviews with no blocker or major, minors declined apart from disputes) replays it per turn with the same boundaries, by day and session: skipping headless and opted-out sessions as the gate does: a replay from the per-turn gate's install (2026-11-11 09:40) to 2026-11-12 blocked 3 of 13 turns with edits, all product writes; before the `cd`, escaped-quote and nested `$( )` fixes it blocked 20 of 33, mostly an orchestrator's bookkeeping |
```

## 6. Evidence: reproducible scripts, 30-day split, outcome metric, and removal gate

### Reproducible scripts committed with this plan

1. **Transcript audit & outcome metric**: `bun .claude/plans/048-loop-guard/scan-loops.ts --days 30` (`.claude/plans/048-loop-guard/scan-loops.ts`; promoted to `.claude/scripts/loop-scan.ts` in Phase 2).
2. **Latency benchmark**: `bun .claude/plans/048-loop-guard/bench-hooks.ts --native-hook /Users/oriol/Desktop/Bjumper/PERSONAL/REPO/poneglyph/.claude/hooks/native-hook.ts` (`.claude/plans/048-loop-guard/bench-hooks.ts`).

### Why `C-RETRY` cannot be the outcome metric (30-day split of the 23 failing turns)

Over the last 30 days (**982 interactive turns**, 248 applicable to `C-RETRY`, 225/248 = 91% pass, **23 failed**):

| Category of the 23 `C-RETRY` failing turns | Count | Share | Reaches `PostToolUseFailure`? |
|---|---:|---:|---|
| `truncationCollision` (`C-RETRY`'s 80-char slice merged distinct errors, e.g., `bun test` header, `Traceback`, `aos: 409 reserved`, worktree isolation, critic brief refused) | **13** | 57% | No — distinct errors (false failure in `C-RETRY`) |
| `varyingNonDeny` (same tool + same error, different inputs: `Agent` concurrent limit x13, `Read` missing x8, `Read` unavailable x3, browser viewport x3 twice) | **5** | 22% | Yes, but varying input (would FP on batch probes if matched blindly) |
| `strictDeny` (all 4 were `ExitPlanMode` denied by `PreToolUse` critic gate) | **4** | 17% | **No** (live probe proved `PreToolUse` denials never fire `PostToolUseFailure`) |
| `varyingDeny` (`Bash` `remote-git-gate` timeout) | **1** | 4% | **No** (`PreToolUse` denial) |
| **`strictNonDeny` (`>=3` identical `(tool, input, 8KB normErr)`)** | **0** | **0%** | **Yes — target of strict guard** |

### Outcome metric & baseline (2026-12-10)

| Metric | Command / source | Baseline today (2026-12-10) | Success signal |
|---|---|---|---|
| **Primary: Strict non-deny repeat rate** (`>=2` and `>=3` per 1,000 turns) | `bun .claude/plans/048-loop-guard/scan-loops.ts --days 30` (Phase 2: `.claude/scripts/loop-scan.ts`) | 30d (982 turns): `>=2` = **3 (3.05/1k)**, `>=3` = **0 (0.00/1k)**. Full history (4,036 files, 13,814 turns): `>=2` = **17 (13 real)**, `>=3` = **3 (0 real, 3 scratchpad A/B)**. | Escalation rate (`>=3` / `>=2`) stays 0% on real turns; `count=2` warnings prevent `count=3` retries. |
| **Primary: `Bash` same-8KB-error debugging cycles** (`>=3` w/ edits per 1,000 turns) | Same scan script | 30d: **1 (1.02/1k)**. Full history: **9**. | Drops toward 0; cycles stop after warning at 3 rather than continuing to 4–5+. |
| **Telemetry: fires & escalation ratio** | `<project>/.claude/learned/loop-guard.log` | 0 (new) | ≥70% of `count=2` fires never reach `count=3`, and <30% false positives on manual review of fires. |
| **Latency overhead** | `~/.claude/learned/hook-runs/YYYY-MM.jsonl` | Claude: 0 ms on 97.2% successes; Codex/Grok/`agy` thin no-op: **12.8–13.4 ms p50**. | Stays ≤25 ms p50 on failures and ≤15 ms p50 on native no-op `PostToolUse`. |

### Removal criterion (`N = 30` calendar days)

Review `loop-guard.log` and re-run `bun .claude/scripts/loop-scan.ts --days 30` **30 calendar days** after install (~900–1,000 interactive turns at the measured 982 turns/30d rate; at 3 events/30d, 30 days keeps the Poisson probability of seeing 0 events by pure chance under 5%, `e^-3 = 0.05`, vs 22% at 14 days).
**Remove the hook completely** (code, tests, and registrations across all hosts) if **either**:
1. It fired on **0 real loops** across those 30 days (zero true positives), **or**
2. Its **false-positive rate exceeds 30%** of fires.

*(The full task bench is parked and not built.)*

## 7. Tests

All tests live in **`.claude/hooks/__tests__/loop-guard.test.ts`** (plus native-hook integration assertions once Patch 5.4 is applied). Every test fails without the implementation:

1. **Full 8 KB normalization & non-collision**:
   - **Same test-runner header, different assertion past char 160**: two `bun test` failures sharing an identical 200-char header (`bun test v1.4.2 ... suite.test.ts:`) with different failing assertions at char 220+ MUST produce distinct hashes and stay **silent**.
   - **3-digit status & exit code preservation**: `HTTP 404` vs `HTTP 500` and `Exit code 1` vs `Exit code 2` produce distinct hashes (stay silent), while timestamps, UUIDs, hex pointers, durations (`42ms` vs `98ms`), and line numbers (`line 12` vs `line 19`) fold to the same hash.
   - Identical inputs with reordered JSON keys produce the same hash.
2. **Warn once at 2, escalate once at 3, silent at `>=4`**:
   - 1st failure → `null`.
   - 2nd identical `(tool, input, 8KB normErr)` → initial factual warning (mentions `within this turn`, never `in a row`, cites `Skill(troubleshooting)` §Stuck).
   - 3rd identical failure → escalated warning.
   - 4th and 5th identical failures → `null` (no repeated spam).
3. **Shell debugging cycle (same 8 KB error across varying commands + edits)**:
   - `Bash("bun test")` fail E1 → `Bash("bun test foo.test.ts")` fail E1 → `Bash("bun test foo.test.ts -t case")` fail E1 → warns once on 3rd failure, silent on 4th.
   - 3 `Bash` calls with 3 distinct assertions under the same `bun test` header → stays silent.
4. **Real anonymized transcript fixtures**:
   - Edit-test loop (`Bash("bun test")` failing 3× with the exact same assertion across 2 edits) → warns at 2, escalates at 3, silent at 4.
   - Non-loop batch probe (`WebFetch` failing on 4 distinct URLs with `No data for 30s`) → stays silent.
   - Non-loop interrupt (`is_interrupt: true` repeated 3×) → stays silent.
5. **Turn/agent isolation, TTL, rotation, and concurrency**:
   - Claude `prompt_id` isolation: failure 1 under `prompt_id: "p1"` and failure 1 under `prompt_id: "p2"` do NOT combine (no `UserPromptSubmit` hook needed).
   - Subagent isolation: `agent_id: "a1"` does not leak into main or `"a2"`.
   - TTL: entries older than 10 min do not count.
   - Atomic rename rotation: when file exceeds 64 KB, rotates via `renameSync` to `.prev` without in-place truncation/rewrite; opportunistic GC removes files > 24 h old.
   - **Concurrency (`TokenEconomizer#142` regression)**: 6 parallel `bun .claude/hooks/loop-guard.ts` child processes posting the same failure simultaneously produce 6 intact JSONL lines (zero corrupt JSON lines) and never crash.
6. **Multi-host adapters (Codex, Grok, Antigravity, FreeHand)**:
   - `extractNativeError`: extracts errors from Codex `tool_response` (`is_error`, non-zero exit code, error text) and Grok `toolResponse`/`error`, returns `null` on clean success, and sets `errorless: true` when only `exit status N` is present.
   - **Antigravity errorless mode**: `error: "exit status 1"` x2 → silent; successful `edit_file` appends reset marker; next `error: "exit status 1"` x2 → still silent; `error: "exit status 1"` x3 with no edit between → stages warning once (delivered once by `takeLoopNote("agy", session)`), 4th → silent.
   - **Grok two-stage**: `PostToolUse` failure x2 stages note via `stageLoopNote("grok", session, warning)`; `takeLoopNote("grok", session)` returns it once and unlinks.
   - **FreeHand `pre_bash`**: 3 consecutive identical `bun test` → `null`; 4th → returns stderr reason (soft block once); 5th → `null` (allowed); 6 consecutive `git status` (polling allowlist) → `null`.
7. **CLI contract, telemetry & privacy**:
   - Valid `PostToolUseFailure` JSON on stdin outputs valid `{ hookSpecificOutput: { hookEventName: "PostToolUseFailure", additionalContext } }` with exit 0.
   - Malformed stdin exits 0 with empty stdout (fail-open).
   - `learned/loop-guard.log` is written ONLY on fire, and contains no raw commands, inputs, or error bodies.

## 8. Risks and mitigations

| # | Risk | Mitigation |
|---|---|---|
| R1 | **Concurrent `PostToolUseFailure` / `PostToolUse` writes corrupting state** (`microsoft/TokenEconomizer#142`). | Append-only JSONL (`appendFileSync` of one `< 220 B` line, atomic under POSIX `O_APPEND`); never rewrite/prune live files in place; rotate > 64 KB by atomic `renameSync`. Verified by a 6-process parallel test. |
| R2 | **Non-standard numeric error codes outside 100–599 folded to `#`** (e.g., app-specific errno 1045 vs 1062) while 3-digit HTTP/status codes (100–599) and exit codes stay verbatim. | Full 8 KB normalized error text (not 160 chars) keeps surrounding error messages distinct even if a 4-digit code folds; verified by unit tests asserting `HTTP 404` ≠ `HTTP 500`, `Exit code 1` ≠ `Exit code 2`, and identical test-runner headers with different assertions stay silent. |
| R3 | **Codex and Grok `PostToolUse` error payload shapes are `[unverified]` live**, and Codex requires `/hooks` trust. | `extractNativeError()` checks standard fields defensively and detects exit-code-only payloads (`errorless: true`); fails open silently when unrecognized. Verify in one live session per host after sync (`harness-adapters.md:178`). |
| R4 | **Antigravity (`agy`) gives only `"exit status 1"` without stderr** (`hooks.md:268`). | Reset failure state on successful edit tools (append-only `{"reset":1}`) and trigger once at threshold 3, reducing simulated FP from 88–100% to 0%. |
| R5 | **FreeHand `pre_bash` has no error/exit visibility** and could annoy on intentional repeated commands. | Skip read/status/polling commands, require 4 consecutive identical commands within 2 minutes, and soft-block **once** (5th passes). |
| R6 | **Privacy leak in state or log files**. | Store only truncated SHA-256 hashes + tool name in `$TMPDIR/poneglyph-loop-guard/*.jsonl`, and only `<ts> <host> <session> <agent> <tool> <kind> count=<N>` in `learned/loop-guard.log`. |
| R7 | **Dead-config weight if real loops stay rare**. | Hard 30-day removal gate (Section 6): remove completely if 0 true positives or >30% FPs after 30 days. |

## 9. Open questions for the user

1. **Include `Edit` `A→B→A→B` oscillation detection in v1?**
   - **Recommended: No for v1.** Across 4,036 transcripts (13,814 turns), true `Edit` `A→B→A→B` oscillation occurred **1 time** and `Write` `H1→H2→H1` occurred **0 times** (while single revert `A→B→A` occurred 16 times, mostly intentional rollbacks). Detecting it on Claude would require adding a `PostToolUse` hook (`matcher: "Edit"`) that fires on thousands of normal edits for a 1-in-13,814 event.
2. **Keep the secondary `Bash` same-8KB-error debugging-cycle rule (threshold 3 across varying shell commands)?**
   - **Recommended: Yes.** It triples coverage of real debugging loops (9 turns vs 3 strict across 4,036 transcripts), adds **0 extra hook invocations** (rides the exact same `PostToolUseFailure` / `PostToolUse` call), and avoids truncation collisions by hashing the full 8 KB normalized error.
3. **Keep the FreeHand `pre_bash` soft one-shot block at 4 consecutive identical non-polling commands?**
   - **Recommended: Yes.** FreeHand only acts on `pre_bash` with no error visibility; a one-shot block at 4 consecutive identical non-polling commands (allowing the 5th) adds 0 extra process spawns, fires only 10 times across 4,036 simulated transcripts, and gives FreeHand a homogeneous safeguard without trapping legitimate reruns.
