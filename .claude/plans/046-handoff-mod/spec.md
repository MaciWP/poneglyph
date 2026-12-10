---
id: "046-handoff-mod"
created: "2026-12-10"
revised: "2026-12-10"
approved: "2026-12-10"
mode: full
phase: 1
status: approved
---

# 046-handoff-mod: Automatic Session Handoff Mod & Cross-Host `/handoff`

## 1. Goal, Purpose, and Definition of Done

**Goal:** Build a Claude Code mod (`plugins/handoff`) that detects session degradation or a plan switch, writes a structured 8-section handoff document (mode `0600`, secrets excluded), clears the session, and resumes automatically — paired with a shared manual `/handoff` skill (`.claude/skills/handoff/SKILL.md`, evaluated against a command in Section 4.5) that writes the same document across all five hosts (Claude Code, Codex, Grok Build, Antigravity, FreeHand).

**Purpose:** For Oriol running long multi-phase coding sessions in Poneglyph (with or without Agentic OS), repeated compactions and multi-turn drift degrade rule adherence and spend tokens on compressed history (30-day baseline: 52.7% of all tokens are spent past compaction 2, 74.3% in sessions with ≥3 compactions, up to 18 compactions in one session; `S-ESES-MID` drops from 94.1% to 70.9% at compaction 2; 8 sessions suffered multi-turn English drift streaks of 2–10 turns). Replacing degraded context before the next lossy compaction preserves goal, workboard plan, touched files, failed attempts, and session-local rules without manual copy-paste.

**Definition of Done:**
1. Lead runs the `/clear` probe (Section 4.1, covering both `/probe-clear` and `turn.complete` → `$.clock.after` with a 10 s `Promise.race` timeout) in live Claude Code and confirms Outcome A (`$.command.run({ command: "clear" })` works) or Outcome B (fallback).
2. `plugins/robin` exposes `$.robin.status()` (`types/index.d.ts`, `engine.create`, calling `follow($)` inside `status()` without a redundant `session.end` handler) returning both canary state (`streak`, `lost`, `lastVerdict`) and Robin's own per-answer language verdict (`lastLang`, `lastWords`, `lastEn`, `lastEs` from `languageOf` at `plugins/robin/hooks/core.ts:54,90`), suppresses its `"propose /compact"` wording (`plugins/robin/hooks/core.ts:99,114`) when `handoff` is loaded, bumps `0.1.2` → `0.2.0`, and passes `bun test` + `claude plugin test plugins/robin`.
3. `plugins/workboard` exposes `$.workboard.plan()` (full `tasks[]`, `ticket`, `checks`, `failure`, `planSwitchSeq`, `planCompletedSeq`, `open`, `total`) with structural plan-switch detection (`isPlanSwitch`), bumps `0.4.1` → `0.5.0`, and passes `bun test` + `claude plugin test plugins/workboard`.
4. `plugins/handoff` implements all triggers (language drift, Robin canary lost, workboard plan switch, optional workboard plan end behind a setting, and pre-compaction fill before compaction `N`), 8-section handoff generation (`$.model.fork` primary + `model: "opus", effort: "low"` fallback + deterministic sections + secret redaction + `0600` file permissions), idle gating (including background shell tasks), single-flight + cooldown + `/clear` reset + `$.clock.after` (1 s, 5 s) resume retry backoff + autonomous loop cap, Outcome A auto-clear + Outcome B banner/auto-resume fallback (no duplicate compact button), and JSONL telemetry at `~/.cache/poneglyph/handoff/<session>.jsonl`.
5. `.claude/skills/handoff/SKILL.md` (`disable-model-invocation: true`, `user-invocable: true`) defines the manual cross-host `/handoff` procedure with the identical 8-section schema and secret-exclusion rules; disposable-HOME adapter tests verify installation/discovery across **all five hosts** (`sync-claude`, `sync-codex`, `sync-grok`, `sync-agy`, `sync-freehand`).
6. `bun test` on all touched test files, `claude plugin validate` / `claude plugin test` on `robin`, `workboard`, and `handoff`, and `bun run check:config` all exit 0. Shared-file patches (Section 5) are delivered as clean diffs for the lead to apply.

---

## 2. Reuse Map

**Verdict: Build.** Neither Claude Code nor any existing mod performs structured handoff + clear + resume, and 52.7% of measured token spend occurs past compaction #2 (Section 6). Every building block below is reused rather than duplicated.

| Need | What already exists | Path | Reuse decision |
|---|---|---|---|
| Built-in compaction & context fill | `session.compact`, `session.measure`, `$.session.usage({ breakdown: "summary" })`, `effectiveContext()` | `plugins/robin/.claude-plugin/types/claude-code/index.d.ts:2833-2882`, `10749-10864`; `plugins/hud/hooks/core.ts:488-496`; `plugins/hud/hooks/register.ts:151-187` | **Reuse** `effectiveContext()` + `session.measure` to fire **before** compaction `N`; do not duplicate HUD's compaction button (`plugins/hud/hooks/register.ts:418-445`) |
| Cached transcript completion | `$.model.fork({ prompt })` runs a tool-less completion over the main thread's cached prefix | `plugins/robin/.claude-plugin/types/claude-code/index.d.ts:2625-2643`, `6349-6384` | **Reuse** as primary handoff writer (warm prompt cache, zero tool calls, zero transcript pollution) |
| Fallback model completion | `$.model.complete({ model, system, prompt, effort, maxTokens, timeoutMs })` | `plugins/robin/.claude-plugin/types/claude-code/index.d.ts:2599-2624`; `plugins/log-pose/hooks/register.ts:190-197` | **Reuse** with **`model: "opus", effort: "low"`** (never Sonnet) when `$.model.fork` returns `!isAnswered` |
| Slash command execution | `$.command.run({ command })` (idle-queued; rejects inside a hook the turn waits on) | `plugins/robin/.claude-plugin/types/claude-code/index.d.ts:3073-3083` | **Reuse** (pending live probe) outside `turn.complete` via `$.clock.after` |
| Autonomous turn submission | `$.prompt.submit({ text })` (may return `{ drop }`) | `plugins/robin/.claude-plugin/types/claude-code/index.d.ts:2946-2956`, `9112-9148` | **Reuse** with `$.clock.after` (1 s, 5 s) retry backoff, then toast + `$.ui.notify` (a fresh session has no next `turn.complete`) |
| Post-`/clear` lifecycle | `session.end` (`reason: "clear"`, 1.5 s bound); process stays alive under new `$.session.id()` with no `session.start` | `plugins/robin/.claude-plugin/types/claude-code/index.d.ts:11050-11085`; `plugins/robin/hooks/register.ts:36-44`; `plugins/log-pose/hooks/register.ts:111-130` | **Reuse** `session.end` reset in `handoff`; in `robin`, reuse existing `follow($)` (no redundant `session.end` handler) |
| Per-answer language detection | `languageOf()` (`lang`, `es`, `en`, `words`) run inside `check()` on every main reply | `plugins/robin/hooks/core.ts:54-58,84,90`; `.claude/hooks/lib/language.ts:3-14` | **Reuse directly via `$.robin.status()`** — do **not** build a second detector in `handoff`; `handoff` owns only the streak threshold and false-positive guard |
| Background work waiting gate | `BACKGROUND` tool set + `run_in_background === true` + `task-notification` + `backgroundTaskId` | `plugins/robin/hooks/register.ts:7,48-78`; `plugins/workboard/hooks/register.ts:454` | **Reuse** verbatim in `handoff`'s idle gate so background subagents and background shell tasks are never orphaned |
| Inter-mod RPC & plugin detection | `on("engine.create", (_, e, next) => ...)` (`e.plugins: readonly string[]`) + `types/index.d.ts` + consumer `try/catch` | `plugins/robin/.claude-plugin/types/claude-code/index.d.ts:3916-3937`; `plugins/workboard/hooks/register.ts:328-331`; `plugins/hud/hooks/register.ts:131-137` | **Reuse** for `$.robin.status()`, `$.workboard.plan()`, and `robin` checking `e.plugins` for `handoff` |
| Robin canary & reminder | `check()` sets `lost: next >= 2`; `contextLine()` / `boxOf()` propose `/compact` | `plugins/robin/hooks/core.ts:77-116`; `plugins/robin/hooks/register.ts:87-94` | **Extend** `robin` to expose `$.robin.status()` and adjust lines 99 & 114 when `handoff` is loaded |
| Workboard plan & completion | `replace: true` (`core.ts:130-131`), `planAlerts` completion check `done(next) && !done(previous)` (`core.ts:188-190`) | `plugins/workboard/hooks/core.ts:130-131,188-190,231-243`; `plugins/workboard/hooks/register.ts:164-200,354-368` | **Extend** `workboard` with `isPlanSwitch()` and `$.workboard.plan()` |
| User-invocable zero-budget skill | `disable-model-invocation: true` skill skipped by `budget.ts`, `prompt-router.ts`, and `log-pose` | `.claude/skills/whats-new/SKILL.md:1-13`; `.claude/scripts/lib/budget.ts:77`; `.claude/hooks/prompt-router.ts:177`; `plugins/log-pose/hooks/core.ts:303` | **Reuse** pattern for `.claude/skills/handoff/SKILL.md` — reaches all 5 hosts natively at 0 always-loaded bytes |
| Telemetry & compliance scripts | `collectTranscripts()`, `parseComplianceTurns()`, `RULES` | `.claude/scripts/usage-profile.ts`; `.claude/scripts/compliance.ts:40-140` | **Reuse** for baseline and post-rollout measurement |

---

## 3. Host Table

Using the recommended **skill** packaging (`.claude/skills/handoff/SKILL.md` with `disable-model-invocation: true`, `user-invocable: true`; full evaluation in Section 4.5):

| Host | Auto-handoff mod | Manual `/handoff` | Reason & proof |
|---|---|---|---|
| **Claude Code** | **native** (`plugins/handoff`) | **native** (`/handoff` via `.claude/skills/handoff/SKILL.md`) | Mod SDK (`plugins/robin/.claude-plugin/types/claude-code/index.d.ts`) is Claude-only. `sync-claude.ts:16` links `skills/` into `~/.claude/skills/`; user-invocable skills appear as `/handoff` (`.claude/skills/harness-config/references/t02-command.md:12,26`) with 0 always-loaded bytes (`.claude/scripts/lib/budget.ts:77`). Auto-clear uses Outcome A or degrades to Outcome B. |
| **Codex** | **absent** | **native** (`$handoff` linked skill) | No mod SDK; hooks cannot clear sessions or submit turns (`.claude/docs/harness-adapters.md:9-16,74-76`). `sync-codex.ts:12-16,51-55` links `.claude/skills/handoff` directly into `$CODEX_HOME/skills/handoff` (no generated wrapper needed). |
| **Grok Build** | **absent** | **native** (`/handoff` via Claude compat) | No mod SDK; passive hook stdout is dropped (`.claude/docs/harness-adapters.md:78-82`). Grok discovers `~/.claude/skills/handoff/SKILL.md` directly via `[compat.claude]` (`.claude/docs/harness-adapters.md:13`, `.claude/scripts/sync-grok.ts:2,52`). |
| **Antigravity (`agy`)** | **absent** | **native** (linked skill in `~/.gemini/config/skills/handoff`) | No mod SDK; only `PreToolUse` and `PreInvocation` hooks exist (`.claude/docs/harness-adapters.md:104-116`). `AGY.commands` is `false` (`.claude/scripts/lib/agents-md-host.ts:98`), **but** `hostLinks(AGY)` links every core skill directory natively (`agents-md-host.ts:40`, `agents-md-host.test.ts:76`), so `handoff` appears directly in Antigravity's native `<skills>` catalog. |
| **FreeHand** | **absent** | **native** (linked skill in `~/.freehand/skills/handoff`) | No mod SDK; only `pre_bash` hook acts and other events drop output (`.claude/docs/harness-adapters.md:104-114`). `hostLinks(FREEHAND)` links every core skill into `~/.freehand/skills/handoff` (`agents-md-host.ts:40`). Whether FreeHand also exposes linked skills as `/handoff` slash syntax is `[unverified]`; if slash syntax is later required there, `FREEHAND` can read skills or add a thin command wrapper (`ponytail:`). |

---

## 4. Design

### 4.1 Lead Probe (Pre-Approval Gate for `$.command.run({ command: "clear" })`)

`$.command.run` rejects inside a hook the turn is waiting on (`index.d.ts:3078`), and whether it accepts built-in `"clear"` (or hangs) is `[unverified]`. Before approving Phase 2, the lead creates a disposable mod in `$TMPDIR/probe-clear-mod/` that tests **both** entry paths — manual `/probe-clear` (`command.run`) and the real `turn.complete` → `$.clock.after` path — with a **10 s `Promise.race` timeout** on `$.command.run`:

```text
$TMPDIR/probe-clear-mod/
├── .claude-plugin/plugin.json
└── hooks/
    ├── hooks.json
    └── register.ts
```

- **`.claude-plugin/plugin.json`**:
  ```json
  { "name": "probe-clear", "version": "0.0.1", "description": "Probe $.command.run clear + resume" }
  ```
- **`hooks/hooks.json`**:
  ```json
  { "modules": ["./register.ts"] }
  ```
- **`hooks/register.ts`**:
  ```ts
  import type { EngineInterface, Register } from "claude-code";

  let endReason: string | null = null;
  let endSessionId: string | null = null;
  let armedFromPrompt = false;

  function scheduleProbe($: EngineInterface, source: "command" | "turn.complete") {
    $.clock.after(100, async () => {
      const tmp = (await $.env.get("TMPDIR")) ?? "/tmp";
      const out = `${tmp}/probe-clear-${source}.json`.replace("//", "/");
      const beforeId = await $.session.id();
      const beforeMsgs = (await $.session.messages().catch(() => [])).length;
      const commands = (await $.command.list().catch(() => [])).map((c) => c.name);
      endReason = null;
      endSessionId = null;

      let runResult: unknown = null, runError: string | null = null, timedOut = false;
      try {
        const raced = await Promise.race([
          $.command.run({ command: "clear" }).then((value) => ({ kind: "ok" as const, value })),
          $.clock.sleep(10_000).then(() => ({ kind: "timeout" as const })),
        ]);
        if (raced.kind === "timeout") { timedOut = true; runError = "timeout"; }
        else runResult = raced.value;
      } catch (err) {
        runError = String((err as Error)?.message ?? err);
      }

      await $.clock.sleep(300);
      const afterId = await $.session.id();
      const afterMsgs = (await $.session.messages().catch(() => [])).length;
      let submitResult: unknown = null, submitError: string | null = null;
      try {
        submitResult = await $.prompt.submit({ text: "Reply with the single word OK and nothing else." });
      } catch (err) {
        submitError = String((err as Error)?.message ?? err);
      }

      await $.fs.write(out, JSON.stringify({
        source, clearInList: commands.includes("clear"),
        beforeId, afterId, sessionChanged: afterId !== beforeId,
        beforeMsgs, afterMsgs, endReason, endSessionId,
        timedOut, runResult, runError, submitResult, submitError,
      }, null, 2));
      $.ui.toast(`probe(${source}): changed=${afterId !== beforeId} end=${endReason} err=${runError ?? "none"}`);
    });
  }

  export const register: Register = (on) => {
    on("session.start", async ($, e, next) => {
      const r = await next(e);
      if (e.isInteractive) await $.command.register({ name: "probe-clear", description: "Probe built-in /clear" });
      return r;
    });

    on("session.end", async (_, e, next) => {
      endReason = e.reason;
      endSessionId = e.sessionId;
      return next(e);
    });

    on("prompt.submit", async (_, e, next) => {
      if (e.origin.kind === "composer" && e.text.includes("PROBE_CLEAR_TURN")) armedFromPrompt = true;
      return next(e);
    });

    on("turn.complete", async ($, e, next) => {
      const r = await next(e);
      if (!e.agentId && !e.isAborted && armedFromPrompt) {
        armedFromPrompt = false;
        scheduleProbe($, "turn.complete");
      }
      return r;
    });

    on("command.run", { command: "probe-clear" }, async ($) => {
      scheduleProbe($, "command");
      return { text: "probe-clear scheduled (100 ms)" };
    });
  };
  ```
- **Run procedure:**
  1. `claude --plugin-dir "$TMPDIR/probe-clear-mod"`
  2. Send `PROBE_CLEAR_TURN say hi` (exercises the real `turn.complete` → `$.clock.after` path); wait ~12 s and inspect `cat "$TMPDIR/probe-clear-turn.complete.json"`.
  3. Optionally run `/probe-clear` in a second exchange to compare `cat "$TMPDIR/probe-clear-command.json"`.
- **Expected results & branch decision:**
  - **Outcome A (`clear` works):** `timedOut === false`, `runError === null`, `endReason === "clear"`, `sessionChanged === true`, `afterMsgs === 0`, `submitError === null`, `submitResult.drop === undefined`, and the fresh session replies `OK`. → Enable autonomous `$.command.run({ command: "clear" })` (still wrapped in a 10 s `Promise.race` guard) as primary path, keeping Outcome B as runtime degradation if `clear` ever rejects or times out.
  - **Outcome B (`clear` rejected, timed out, or no-op):** `timedOut === true` OR `runError !== null` OR `sessionChanged === false` OR `endReason !== "clear"`. → Skip `$.command.run({ command: "clear" })`; use the **guided clear + automatic post-clear resume** path: mod writes the verified `0600` handoff doc, arms `pendingResume` in memory and `$.store`, renders an `AbovePrompt` banner (`Handoff listo (<path>) · ejecuta /clear para reiniciar y retomar`) with **only** a `Descartar` button (no duplicate compaction button — `plugins/hud/hooks/register.ts:418-445` already proposes compaction), fills `/clear` via `$.prompt.fill({ text: "/clear", mode: "replace" })` only when `(await $.prompt.read()).text === ""`, and sends toast + `$.ui.notify`. Once the user executes `/clear`, `session.end` (`reason: "clear"`) fires and the mod submits the resume prompt automatically with `$.clock.after` backoff.

### 4.2 Handoff Document Contract, Writer Pipeline, and Security (`0600` + Secrets)

**Path:** `~/.cache/poneglyph/handoff/<project-slug>/handoff.md` (plus timestamped copy `<timestamp>-<short-session>.md`, pruned to latest 10 per project). Never writes inside a Git working tree unless the user passes an explicit path to `/handoff <path>`.

**Permissions & secret hygiene:**
- Every file written by `plugins/handoff` is written with **mode `0600`** inside a `0700` directory via:
  ```sh
  umask 077 && mkdir -p "$(dirname "$1")" && cat > "$1" && chmod 600 "$1"
  ```
  (with `$.fs.write` + best-effort `chmod 600` fallback if `/bin/sh` is unavailable; `ponytail: POSIX mode 0600 only, enforce Windows ACLs if handoff runs natively on Windows`).
- Both the mod's fork/fallback prompt and `.claude/skills/handoff/SKILL.md` explicitly instruct the writer: **never include tokens, API keys, passwords, cookies, bearer headers, private keys, or `.env` values; reference variable names or file paths only.**
- Before writing to disk, pure `redactSecrets(markdown)` in `plugins/handoff/hooks/core.ts` strips known secret patterns (`sk-...`, `ghp_...`, `xox[baprs]-...`, `Bearer <token>`, `-----BEGIN ... PRIVATE KEY-----`, `KEY=value` credential assignments) as defense-in-depth.

**Exact 8-section schema** (YAML frontmatter + 8 `##` headings):
1. `## Goal` — user's original ask, active acceptance criteria / DoD.
2. `## Where work stopped` — exact task, step, file/line, and in-progress state.
3. `## Files touched` — deterministic union of files edited via `Edit`/`Write`/`MultiEdit`/`NotebookEdit` + `git status --short` (capped at 60 lines).
4. `## What changed` — completed edits, commits, and verified checks.
5. `## What failed (do not retry it)` — deterministic list of recent failed tool/Bash calls + semantic dead-ends / rejected approaches.
6. `## Next step` — single concrete first action immediately after resuming.
7. `## Workboard plan` — deterministic snapshot from `$.workboard.plan()` (ticket, markdown table of tasks, recent checks, plus a fenced `json` block `{ replace: true, ticket, tasks }` ready for `mcp__workboard__progress`). `None.` when no plan exists.
8. `## Rules the session gave itself` — session-local decisions, constraints, user corrections, and preferences not already in `CLAUDE.md`.

**Writer pipeline in `plugins/handoff`:**
1. Gather deterministic facts: `$.session.id()`, `$.session.root()`, `git rev-parse --abbrev-ref HEAD`, `git rev-parse --short HEAD`, `git status --short`, tracked `touchedFiles` + `failedCalls`, and `$.workboard.plan()` (`try/catch`).
2. Call `$.model.fork({ prompt })` (warm prompt cache, tool-less) to synthesize the 6 semantic sections, explicitly instructing secret exclusion and grounding with `failedCalls`.
3. If `$.model.fork` returns `!isAnswered`, fall back to `$.model.complete({ model: "opus", effort: "low", maxTokens: 2500, timeoutMs: 30_000, ... })` (never Sonnet) over a bounded tail of `$.session.messages()` (last 24 messages, ≤40k chars).
4. Assemble deterministic sections (`Files touched`, `Workboard plan`) + semantic sections, run `redactSecrets()`, and validate with `validateHandoffDoc(md)` (all 8 headings present; `Goal`, `Where work stopped`, and `Next step` non-empty).
5. Write with mode `0600` and verify `$.fs.exists(path)`. If generation or validation fails, **abort clear**, log `{ ev: "abort", why }`, toast the failure, and keep the current session intact.

### 4.3 Triggers, Language-Drift Detector, Workboard `replace: true` Verification, and Anti-Loop Guards

#### Trigger 1: Language drift (`english-drift`) — reuses Robin's `languageOf`, streak + guard only
- **Single detector (no duplication):** `plugins/handoff` does **not** implement a second language detector. `plugins/robin` already classifies every main reply with `languageOf(found ? found.body : answer)` inside `check()` (`plugins/robin/hooks/core.ts:54-58,84,90`) and exposes `{ lastVerdict, lastLang, lastWords, lastEn, lastEs, lastTurnId }` through `$.robin.status()`. If `robin` is absent/disabled, `english-drift` stands down cleanly.
- **Streak & false-positive guard owned by `handoff` (evaluated inside `$.clock.after(50)` after `turn.complete`):**
  1. **Ignore non-final / waiting / skipped turns:** if `status.lastVerdict === "wait" || status.lastVerdict === "skip" || status.lastVerdict === null` or `status.lastTurnId === lastRobinTurnId`, leave `englishStreak` unchanged (eliminates 3 of the 4 weak rows observed in the 25-day Robin log, which were `verdict: "wait"`).
  2. **Explicit English opt-in guard:** on `prompt.submit` (`origin.kind === "composer" || origin.kind === "bridge"`), if the user's prompt explicitly asks for English (`/\b(in english|en ingl[eé]s|english only|traduce al ingl[eé]s|reply in english|write\b.{0,24}\benglish)\b/i`), set `englishOptIn = true` for that turn and reset `englishStreak = 0`.
  3. **Threshold on Robin's own counts:** count a turn as English drift iff `!englishOptIn && status.lastLang === "en" && status.lastWords >= 15 && status.lastEn >= 3 && status.lastEn >= status.lastEs * 2` (in 25 days of Robin logs, 83/87 `lang: "en"` rows meet this threshold while all 4 weak/short hits are filtered out); otherwise reset `englishStreak = 0`.
  4. **Consecutive streak (`HANDOFF_ENGLISH_STREAK`, default `2`):** in the 25-day Robin log (Section 6.1), 28 of 42 English episodes self-corrected after 1 turn thanks to Robin's reminder (`plugins/robin/hooks/core.ts:98`), while 14 episodes across 8 sessions persisted for 2–10 consecutive turns. Requiring 2 consecutive English answers avoids false clears on single slips while catching every real drift episode.

#### Trigger 2: Robin canary lost (`robin-lost`)
- Evaluated **inside the `$.clock.after(50, ...)` callback** after `turn.complete` (never synchronously inside `turn.complete`, because hook order between mods is undefined and `robin`'s handler may run after `handoff`'s).
- Calls `$.robin.status()` inside `try/catch`; fires when `status.lost === true && status.sessionId === sessionId && status.lastTurnId !== lastRobinTurnId`.
- **Robin coordination:** in `plugins/robin/hooks/register.ts`, `on("engine.create", (_, e, next) => ...)` checks `handoffLoaded = e.plugins.some((p) => p === "handoff" || p.startsWith("handoff@"))` and passes `handoffLoaded` into `contextLine(c, handoffLoaded)` (`plugins/robin/hooks/core.ts:99`) and `boxOf(c, handoffLoaded)` (`core.ts:114`). When `handoff` is loaded, Robin replaces `"tell the user and propose /compact"` / `"conviene /compact."` with `"handoff will reset the session"` / `"handoff reiniciará la sesión."`. Robin drops no `session.end` handler: `$.robin.status()` calls existing `follow($)` (`plugins/robin/hooks/register.ts:36-44`), which resets `streak` and `last` on a new session id.

#### Trigger 3: Workboard plan switch (`workboard-plan-switch`) & optional plan end (`workboard-plan-end`)
- **Is `replace: true` alone reliable? No.** In `plugins/workboard/hooks/core.ts:130-131`, `replace: true` clears `base = []`, and `plugins/workboard/hooks/register.ts:280` instructs `replace: true starts a new plan`. However, measuring 30 days of real transcripts (432 sessions, 341 `replace: true` calls; Section 6.1) proved:
  - 105 were the session's first plan (`previous.length === 0`).
  - Of the 236 subsequent `replace: true` calls, **121 (51.3%) reused the exact same task IDs** (Claude rewriting/refreshing the same plan), and additional calls reused identical feature titles with renumbered IDs (observed directly: `["Tareas abiertas con IA", "Interfaz y skill"]` → identical titles, 0 ID overlap).
- **Reliable signal (`isPlanSwitch(previous, next, replace)` in `plugins/workboard/hooks/core.ts`):** returns `true` iff `replace === true && previous.length > 0 && next.length > 0 && idOverlap(previous, next) === 0 && featureTitleJaccard(previous, next) < 0.25` (lowercased, accent-folded tokens of top-level feature titles). Requiring **`next.length > 0`** is mandatory because `replace: true` with an empty `tasks: []` list empties the board rather than starting a new plan (`plugins/workboard/hooks/core.ts:270`, verified as `"vaciado"` in `plugins/workboard/tests/native.test.ts:332-333`). When `true`, `workboard` increments `planSwitchSeq`. Because `publish()` already replaced `state.tasks` with the new plan, `handoff` reads `$.workboard.plan()` (containing the new plan), writes the handoff document with that new plan, and clears the old plan's context.
- **End of a workboard plan (optional, behind setting):** disabled by default; enabled with `HANDOFF_ON_PLAN_END=1`. `workboard` reuses `done(next) && !done(previous)` from `planAlerts` (`plugins/workboard/hooks/core.ts:188-190`) to increment `planCompletedSeq`; `handoff` triggers `workboard-plan-end` only when `HANDOFF_ON_PLAN_END=1` and `plan.planCompletedSeq > lastPlanCompletedSeq`.

#### Trigger 4: Compaction limit `N = 2` (`pre-compact`) — fires right BEFORE compaction #2
- **Empirical basis (detailed in Section 6.2):** The user asked for a compaction count `N` backed by empirical evidence; a pre-compaction context-fill gate is justified only if the evidence supports it better than waiting until after compaction `N`. Two findings make **pre-empting compaction `N = 2`** strictly better supported than firing after compaction `N = 2`:
  1. **Why `N = 2`:** `arXiv:2610.31778` shows monotonic rule erosion with compaction count (~1/3 dropped at #1) and `arXiv:2606.22528` shows 0% → 19% Claude policy violation after compaction, while no published paper calibrates an exact integer cliff for Opus 5.5 at 300k (evidence for a specific integer is indirect). Our local 30-day data fills that gap: adherence stays near baseline through compaction 1 (`S-ESES-MID` 94.1% → 92.6%, `S-ESES` 99.6% → 98.8%; 51 sessions finish cleanly in 1 compaction), then drops sharply at compaction 2 (**70.9%** / **94.8%**), with **52.7%** of all token volume spent past compaction #2.
  2. **Why fire right before compaction #2 (via `session.measure` + `effectiveContext`) instead of after it:** `Compact-Bench` (`arXiv:2610.31710`) proves LLM compaction summaries retain only **15.7%** of recurring details at a compaction boundary, and `Context Rot` / `NoLiMa` show accuracy already degrades as context approaches the window cap. Waiting until after compaction #2 means `$.model.fork` summarizes an already-compressed summary; pre-empting at `compactions >= N - 1 && effectiveContextPct >= 80` captures the live uncompacted turns since compaction 1 right before Claude Code's ~90% (~270k) auto-compact #2 runs (`plugins/hud/hooks/core.ts:487-496`).
- **Implementation:**
  - `handoff` tracks `compactWindow = u.context.breakdown?.rawMaxTokens` (`$.session.usage({ breakdown: "summary" })`) and `effectiveContextPct = effectiveContext(e.context, compactWindow).percent` on `on("session.measure")` (`plugins/hud/hooks/core.ts:492-496`).
  - `on("session.compact")` runs `const r = await next(e)` and increments `compactions++` **only** when `!e.agentId && e.trigger !== "precompute" && !r.skip`.
  - **Rule (`HANDOFF_COMPACT_LIMIT = 2`, `HANDOFF_PRE_COMPACT_PCT = 80`):** fire when `(compactions >= N - 1 && effectiveContextPct >= 80)` **OR** backstop `compactions >= N` (if a manual `/compact` or single large tool output jumped straight past 80%). Setting `HANDOFF_COMPACT_LIMIT=1` pre-empts compaction #1; setting `HANDOFF_PRE_COMPACT_PCT=100` degrades to pure post-compaction counting at `N`.

#### Idle Gate, Cooldown, `/clear` Reset, and Backoff Resume
- **Interactive only:** active on `session.start` (`e.isInteractive`) or `session.attach` (`desktop`), mirroring `workboard` and `hud`.
- **Idle gate (waits for background shell tasks AND subagents):**
  - Copy Robin's `waiting` tracking (`plugins/robin/hooks/register.ts:7,48-78`) plus Workboard's `backgroundTaskId` check (`plugins/workboard/hooks/register.ts:454`): `BACKGROUND = new Set(["Agent", "Task", "Monitor", "ScheduleWakeup", "Workflow"])`; any non-denied, non-errored call to `BACKGROUND`, `run_in_background === true`, or a `Bash` result carrying `backgroundTaskId` sets `waiting = true`. A `task-notification` prompt sets `waiting`/`notified` identically to `plugins/robin/hooks/register.ts:50-53`.
  - Before executing handoff, require ALL of: `!working`, `!waiting`, no agent in `$.agent.list()` with status in `["pending", "running", "waiting"]`, and `(await $.prompt.read()).text.trim() === ""` (user is not mid-draft). If blocked, keep `pendingReasons` armed and re-check on the next `turn.complete` (after `$.clock.after(50, ...)`).
- **Single-flight + cooldown + chain cap:** `inFlight` lock merges simultaneous triggers into one `reasons[]` list. On `session.end` (`reason === "clear"`), synchronously reset `compactions`, `effectiveContextPct`, `englishStreak`, `touchedFiles`, `failedCalls`, `lastPlanSwitchSeq`, `lastPlanCompletedSeq`, `lastRobinTurnId`, `waiting`, `pendingReasons`, and arm cooldown (`COOLDOWN_TURNS = 3` AND `COOLDOWN_MS = 120_000`). Cap autonomous handoffs without human input (`composer`/`bridge`) at `MAX_AUTO_CHAIN = 3`; at cap, drop to Outcome B banner + notification.
- **Post-`/clear` resume with `$.clock.after` backoff:** inside `session.end` (`reason === "clear"`, 1.5 s wall-clock bound, `index.d.ts:11053`), never await `$.prompt.submit` — schedule `$.clock.after(150, () => void resumeAfterClear($, 0))`. Because a freshly cleared session has **no next `turn.complete`**, if `$.prompt.submit` returns `{ drop }` or throws, retry via `$.clock.after` with explicit backoff **`[1_000, 5_000]` ms** (2 retries after initial attempt). If all 3 attempts fail, clear `pendingResume` and fire both `$.ui.toast(...)` and `$.ui.notify(..., { title: "Handoff" })` naming the exact handoff file path.

### 4.4 Files to Create or Change (in Build Order)

| Order | Path | Action | Responsibility |
|---|---|---|---|
| 1 | `plugins/robin/types/index.d.ts` | Create | Declare `RobinStatus` (`sessionId`, `streak`, `lost`, `lastVerdict`, `lastLang`, `lastWords`, `lastEn`, `lastEs`, `lastTurnId`, `updatedAt`) and `Robin` (`status()`) on `claude-code` `EngineInterface` |
| 2 | `plugins/robin/hooks/core.ts` | Modify | Add optional `handoffLoaded = false` flag to `contextLine()` (line 99) and `boxOf()` (line 114) to suppress `/compact` advice when `handoff` is loaded |
| 3 | `plugins/robin/hooks/register.ts` | Modify | Hook `engine.create` (`$.robin.status()`, calling `follow($)`, detecting `handoff` in `e.plugins`), track `lastTurnId`/`updatedAt` (no redundant `session.end` handler) |
| 4 | `plugins/robin/.claude-plugin/plugin.json` | Modify | Add `"types": "./types/index.d.ts"`, bump version `0.1.2` → `0.2.0` |
| 5 | `plugins/robin/tests/core.spec.ts` & `native.test.ts` | Modify | Test `contextLine`/`boxOf` with `handoffLoaded`, `$.robin.status()` before/after `lost` and across `/clear` session-id switch |
| 6 | `plugins/workboard/types/index.d.ts` | Modify | Add `WorkboardTask`, `WorkboardPlan`, and `plan: () => Promise<WorkboardPlan>` on `Workboard` |
| 7 | `plugins/workboard/hooks/core.ts` | Modify | Export pure `isPlanSwitch(previous, next, replace)` (disjoint IDs + feature title Jaccard `< 0.25`) and `isPlanCompleted(previous, next)` |
| 8 | `plugins/workboard/hooks/register.ts` | Modify | Track `planSwitchSeq` and `planCompletedSeq` (reset in `adopt()`), expose `$.workboard.plan()` in `engine.create` |
| 9 | `plugins/workboard/.claude-plugin/plugin.json` | Modify | Bump version `0.4.1` → `0.5.0` |
| 10 | `plugins/workboard/tests/core.spec.ts` & `native.test.ts` | Modify | Test `isPlanSwitch()` (same-ID refresh, renumbered-title copy, genuine disjoint switch), `isPlanCompleted()`, and `$.workboard.plan()` across `/clear` |
| 11 | `plugins/handoff/.claude-plugin/plugin.json`, `hooks/hooks.json`, `tsconfig.json`, `README.md` | Create | Mod manifest (`version: "0.1.0"`), hook entrypoint, TS config, documentation |
| 12 | `plugins/handoff/hooks/core.ts` | Create | Pure state machine, `effectiveContext` parity helper, compaction filter, English-drift streak & opt-in guard over `RobinStatus` (no duplicate detector), trigger/cooldown/cap logic, `redactSecrets`, 8-section assembler & validator, path slugger |
| 13 | `plugins/handoff/hooks/register.ts` | Create | Mod wiring (`engine.create` marker noun, `session.start`/`attach`/`end`/`measure`/`compact`, `tool.call` idle & file/error tracking, `prompt.submit`, `turn.start`/`step`/`complete`, `$.clock.after` evaluation & `1s/5s` resume backoff, `0600` writer, `AbovePrompt` Outcome B banner with `Descartar` only) |
| 14 | `plugins/handoff/tests/core.spec.ts` & `native.test.ts` | Create | Bun unit suite + deterministic `claude plugin test` integration suite |
| 15 | `.claude/skills/handoff/SKILL.md` | Create | Shared user-invocable manual `/handoff [path]` skill (`disable-model-invocation: true`, `user-invocable: true`, `## Definition of Done`, `## Quality Bar`, 8-section schema, `0600` & secret-exclusion rules) |
| 16 | `.claude/scripts/__tests__/handoff-sync.test.ts` | Create | Disposable-HOME installation/discovery test across all 5 hosts (`sync-claude`, `sync-codex`, `sync-grok`, `sync-agy`, `sync-freehand`) + `SKILL.md` schema/metadata validation |

### 4.5 Evaluation: Manual `/handoff` as a Skill vs. a Command

| Criterion | Skill (`.claude/skills/handoff/SKILL.md`, `disable-model-invocation: true`) | Command (`.claude/commands/handoff.md`) |
|---|---|---|
| **Antigravity (`agy`)** | **Native** — linked into `~/.gemini/config/skills/handoff` (`agents-md-host.ts:40`), visible directly in `<skills>`. | **Fallback** — `AGY.commands === false` (`agents-md-host.ts:98`); user must tell `agy` to read the source file manually. |
| **Claude Code, Codex, Grok** | **Native** on all three (`/handoff` on Claude/Grok, `$handoff` directly linked on Codex via `sync-codex.ts:51-55`). | Native on Claude/Grok, generated wrapper fallback on Codex (`sync-codex.ts:56-70`). |
| **FreeHand** | **Native skill** (`~/.freehand/skills/handoff`); slash invocation `[unverified]`. | Native `/handoff` command (`~/.freehand/commands/handoff.md`). |
| **Repo rules (`system-inventory.md:127`)** | **Complies verbatim** ("**Default to a skill**"; `t02-command.md:12`: "prefer T1"). Matches `.claude/skills/whats-new/SKILL.md:1-13`. Zero changes to `system-inventory.md` or `sync-codex.test.ts:73`. | Forces rewriting `system-inventory.md:127,136`, `harness-adapters.md:14,19`, and `sync-codex.test.ts:73`. |
| **Token & router cost** | **0 always-loaded bytes** (`budget.ts:77`) and **0 router catalog bytes** (`prompt-router.ts:177`, `plugins/log-pose/hooks/core.ts:303`). Adds one `skillBodies.handoff` row in `budget-snapshot.json`. | 0 bytes in `budget-snapshot.json`. |

**Recommendation: Skill (`.claude/skills/handoff/SKILL.md` with `disable-model-invocation: true`, `user-invocable: true`, `argument-hint: "[path]"`).** It gives native 5/5 host coverage (including Antigravity), zero always-loaded or router cost, zero rewrite of `system-inventory.md`, and follows the exact precedent of `.claude/skills/whats-new/SKILL.md`.

---

## 5. Shared-File Patches

No shared files were edited in Phase 1. The lead applies these diffs against the main checkout (`/Users/oriol/Desktop/Bjumper/PERSONAL/REPO/poneglyph`). Files not listed below (`CLAUDE.md`, `AGENTS.md`, `.claude/settings.global.json`, `.claude/docs/system-inventory.md`, `.claude/skills/agent-routing/**`, `.claude/scripts/sync-*.ts`, `.claude/scripts/lib/hosts.ts`, `.claude/scripts/lib/native-hooks.ts`, `package.json`, lock files) need **no changes** when `/handoff` is a `disable-model-invocation: true` skill.

**Post-Phase-2 note for `.claude/scripts/lib/budget-snapshot.json`:** Adding `.claude/skills/handoff/SKILL.md` adds `0` bytes to `alwaysLoaded` (`budget.ts:77`) and one new `skillBodies.handoff` entry; after Phase 2 creates `SKILL.md`, the lead runs `bun .claude/scripts/budget.ts --update` on main (so the exact byte count is recorded cleanly without guessing it in Phase 1).

### 5.1 `.claude/docs/harness-adapters.md`

```diff
--- a/.claude/docs/harness-adapters.md
+++ b/.claude/docs/harness-adapters.md
@@ -47,6 +47,16 @@
 `dev-workflow` `references/03-critic-loop.md`; it is an other-provider call, so it is asked
 first. Port trigger: those hosts used for real work.
 
+## Handoff
+
+| Claude Code | Codex | Grok Build | Antigravity (`agy`) | FreeHand |
+|---|---|---|---|---|
+| `handoff` mod (`plugins/handoff`) + `/handoff` skill | `$handoff` linked skill | `/handoff` via Claude compat | `handoff` linked skill (`~/.gemini/config/skills/handoff`) | `handoff` linked skill (`~/.freehand/skills/handoff`) |
+
+Automatic trigger detection, clear and resume exist only in Claude Code's `handoff` mod.
+On every host, the shared user-invocable skill `.claude/skills/handoff/SKILL.md` writes the
+same 8-section document (mode `0600`, no secrets); the user then clears and pastes the resume line.
+
 Do not replace active global profiles with a development worktree to test
 installation; use disposable homes and the existing adapter integration tests.
 
```

### 5.2 `.claude-plugin/marketplace.json`

```diff
--- a/.claude-plugin/marketplace.json
+++ b/.claude-plugin/marketplace.json
@@ -44,6 +44,11 @@
       "name": "robin",
       "source": "./plugins/robin",
       "description": "Draws each answer's closing ROBIN line as a box in the chat and watches the canary: a missing line, an English answer or two misses in a row turn it red and tell Claude on the next prompt."
+    },
+    {
+      "name": "handoff",
+      "source": "./plugins/handoff",
+      "description": "Writes a structured handoff document, clears the session and resumes automatically on language drift, lost Robin canary, workboard plan switch, or pre-compaction context fill."
     }
   ]
 }
```

---

## 6. Evidence

### 6.1 Local Baseline Measured Today (2026-12-10)

Measured read-only from `~/.claude/projects/**/*.jsonl` (last 30 days, 432 main-session transcripts via `collectTranscripts()` in `.claude/scripts/usage-profile.ts` and `parseComplianceTurns()` in `.claude/scripts/compliance.ts`) and `~/.cache/poneglyph/robin/*.jsonl` (2026-11-15 to 2026-12-10, 276 sessions, 6,160 turns):

| Metric | Baseline | Source |
|---|---|---|
| Main sessions with ≥1 compaction | **155 / 432** (35.9%); **594** total compactions | `~/.claude/projects/**/*.jsonl` (`compact_boundary`) |
| Sessions hitting ≥2 / ≥3 compactions | **104 / 432** (24.1%) / **73 / 432** (16.9%); max **18** in one session (2 sessions) | same |
| Share of tokens spent past compaction #2 / in ≥3-compact sessions | **52.7%** / **74.3%** of all token volume | same (`message.usage`) |
| Manual `/clear` invocations | **41 / 432** sessions (9.5%) | same (`<command-name>/clear</command-name>`) |
| `S-ESES-MID` (progress notes in es-ES) by compaction count | 0 comp: **94.1%** (317/337) → 1 comp: **92.6%** (88/95) → 2 comp: **70.9%** (39/55) | `.claude/scripts/compliance.ts` |
| `S-ESES` (final answer in es-ES) by compaction count | 0 comp: **99.6%** (493/495) → 1 comp: **98.8%** (168/170) → 2 comp: **94.8%** (91/96) | same |
| Robin canary `lost` (2 misses in a row) | **0 / 6,160 turns** across 276 sessions (38 single misses) | `~/.cache/poneglyph/robin/*.jsonl` |
| English turns & drift streaks in Robin logs | **87** turns across **19** sessions; **83/87** strong ratio (`en >= 3 && en >= 2*es`); **28** 1-turn slips vs **14** multi-turn streaks (lengths 2–10) across **8** sessions | same |
| Workboard `replace: true` calls | **341** total: **105** first plans, **236** subsequent (**121** [51.3%] same-ID refreshes; **115** disjoint IDs, including renumbered identical-title copies) | `~/.claude/projects/**/*.jsonl` (`tool_use`) |

### 6.2 Empirical Literature on Compaction & Long-Context Degradation

| Study / Benchmark | URL | Key empirical finding |
|---|---|---|
| **Governance Decay** (Chen, Jun 2026) | https://arxiv.org/abs/2606.22528 | Across 7 model families (1,323 episodes), context compaction raises policy violations from **0% → 30% avg** (**19% on Claude**, up to 59% on DeepSeek/Kimi). Dropped constraints cause **38%** violation rate vs **0%** when retained; soft/project rules decay **8.3×** faster than hard safety norms. |
| **Benchmarks Are Surprisingly Compaction-Friendly** (Oct 2026) | https://arxiv.org/abs/2610.31778 | Explicit task rules erode **monotonically** with compaction count (~**1/3** of rules dropped at compaction #1, ~1.93/3 by #10, ~2.65/3 by #30). In real SWE-chat sessions, **process instructions and negative constraints** are dropped **~6× more often** than feature requirements because feature state lives on disk while rules live only in context. |
| **Compact-Bench** (Oct 2026) | https://arxiv.org/abs/2610.31710 | Across 35 SWE-bench repairs, 146 sessions, 106 production chains, and 14 summarizers: downstream repair damage ranges **5%–64%**; LLM summaries retain at most **16.0%** of recurring details (**15.7%** at boundary 1) vs **79.1%** for deterministic mechanical extraction — directly justifying deterministic extraction of files touched, failures, and workboard state. |
| **The Complexity Trap** (Lindenbauer et al., JetBrains Research / TUM, NeurIPS DL4C 2025) | https://arxiv.org/abs/2508.21433 | On SWE-bench Verified (SWE-agent / OpenHands), simple observation masking halves cost and matches/exceeds iterative LLM summarization, showing repeated LLM summarization adds cost and drift without solve-rate gains. |
| **Context Rot** (Hong, Troynikov, Huber; Chroma Research, Jul 2025) | https://research.trychroma.com/context-rot | Across 18 frontier models (Claude, GPT, Gemini, Qwen), accuracy degrades continuously as input token count grows — well before nominal window limits — especially under non-literal reasoning and distractors. |
| **LLMs Get Lost in Multi-Turn Conversation** (Laban et al., Microsoft & Salesforce Research, May 2025) | https://arxiv.org/abs/2505.06120 | Average **39% performance drop** in multi-turn vs single-turn across frontier LLMs (+112% unreliability) as early assumptions compound without reset. |
| **RULER** (Hsieh et al., NVIDIA, 2024) & **NoLiMa** (Modarressi et al., LMU / Adobe, Feb 2025) | https://arxiv.org/abs/2404.06654 · https://arxiv.org/abs/2502.05167 | Effective context length for multi-hop / non-literal reasoning is far below nominal windows (most 128K+ models fall below 50% of short-context accuracy by 32K tokens on NoLiMa). |
| **Instruction Adherence in Coding Agent Config Files** (McMillan, May 2026) | https://arxiv.org/abs/2605.10039 | Within-session decay (~-5.6% adherence odds per generated function) dominates over config size (already cited in `.claude/docs/system-inventory.md:24`). |

**Honest assessment of strength of evidence for `N` vs context fill:** The literature provides **strong** evidence that lossy compaction erodes standing rules starting at compaction 1 and worsens monotonically (`arXiv:2610.31778`, `arXiv:2606.22528`), that LLM summaries retain only 15.7% of recurring details (`arXiv:2610.31710`), and that raw context growth degrades accuracy before nominal limits (`Context Rot`, `NoLiMa`). However, **evidence for a specific universal integer `N` (e.g. `2` vs `3` on Claude Opus 5.5 at 300k) is weak / indirect** — no published benchmark calibrates that exact operating point. Our proposed rule keeps **`N = 2` compactions** as the user-requested compaction count (anchored to the local 30-day drop at compaction 2: `S-ESES-MID` 92.6% → 70.9%, 52.7% of tokens) and pairs it with **80% pre-compaction fill after compaction 1** strictly because `Compact-Bench` (`arXiv:2610.31710`) shows waiting until after compaction #2 forces `$.model.fork` to read an already lossy 15.7%-retention summary.

### 6.3 How the User Will Know It Helps

Comparing 14-day windows before/after enabling `handoff@poneglyph` via existing `usage-profile.ts`, `compliance.ts`, `~/.cache/poneglyph/robin/*.jsonl`, and `~/.cache/poneglyph/handoff/*.jsonl`:
1. **Compaction chain reduction:** sessions reaching ≥2 compactions drop from **24.1%** toward **<5%**, and tokens spent past compaction #2 drop from **52.7%** toward **<15%**.
2. **Language & style adherence:** multi-turn English drift streaks (`>= 2` consecutive turns, 14 episodes / 8 sessions in 25d baseline) drop to **0 streaks > 2 turns**, and `S-ESES-MID` stays near the 0-compaction baseline (≥93%).
3. **Reliability (`~/.cache/poneglyph/handoff/*.jsonl`):** ≥90% of triggered handoffs write a validated `0600` 8-section document and resume on attempt 1, with **0** runaway chains hitting `MAX_AUTO_CHAIN` and **0** leaked secret patterns.

---

## 7. Tests

Every test below fails before the feature exists and requires no live LLM or network call:

| Test file | Runner | What it verifies |
|---|---|---|
| `plugins/robin/tests/core.spec.ts` & `native.test.ts` | `bun test` & `claude plugin test plugins/robin` | `contextLine(c, true)` and `boxOf(c, true)` replace `/compact` advice when `handoff` is loaded; `$.robin.status()` reports `streak`/`lost` and resets cleanly via `follow($)` after a `/clear` session-id change. |
| `plugins/workboard/tests/core.spec.ts` & `native.test.ts` | `bun test` & `claude plugin test plugins/workboard` | `isPlanSwitch()` rejects first plan, `replace: true` with empty `tasks: []` (board emptied, `workboard/hooks/core.ts:270`), same-ID `replace: true` refresh, and renumbered identical-title copy; accepts genuinely disjoint non-empty `replace: true` plan switch. `isPlanCompleted()` fires only on transition to all-completed. `$.workboard.plan()` returns full `tasks[]`/`planSwitchSeq`/`planCompletedSeq` and resets on session-id change. |
| `plugins/handoff/tests/core.spec.ts` | `bun test` | English-drift streak consumes `RobinStatus` (`lastLang`/`lastVerdict`/`lastWords`/`lastEn`/`lastEs`, no second detector), ignores `wait`/`skip`, suppresses on explicit English opt-in prompt, and fires at streak ≥ 2. Compaction filter ignores `precompute`, subagent (`agentId`), and `skip`. Pre-compaction trigger fires at `compactions >= N - 1 && effectiveContext >= 80%` (plus `compactions >= N` backstop). `redactSecrets()` scrubs tokens/keys. `assembleHandoff()` + `validateHandoffDoc()` enforce all 8 headings. Cooldown & `MAX_AUTO_CHAIN` block loops. |
| `plugins/handoff/tests/native.test.ts` | `claude plugin test plugins/handoff` | End-to-end deterministic engine scenarios: (1) English drift streak = 2 via mocked `$.robin.status()` triggers handoff, while explicit English opt-in prompt or `verdict: "wait"` suppresses it; (2) `robin-lost` read inside `$.clock.after(50)` triggers handoff; (3) `workboard-plan-switch` triggers on non-empty disjoint `replace: true` with new plan embedded and does NOT trigger on `replace: true, tasks: []`; `workboard-plan-end` fires ONLY when `HANDOFF_ON_PLAN_END=1`; (4) pre-compaction trigger fires at `compactions === 1 && effectiveContext >= 80%` BEFORE compaction #2; (5) `$.model.fork` primary + `model: "opus", effort: "low"` fallback + abort-without-clear when both fail; (6) file written with `umask 077` / `chmod 600` and redacted secrets; (7) idle gate defers while background `Bash` (`run_in_background` / `backgroundTaskId`), `Agent`, or user draft is active; (8) Outcome A clear (with 10 s timeout) → `session.end("clear")` reset → `$.prompt.submit` with `1 s`, `5 s` `$.clock.after` retry backoff → toast + `$.ui.notify` on final drop; (9) Outcome B fallback shows `AbovePrompt` banner with `Descartar` only (no compact button) and auto-resumes after user `/clear`. |
| `.claude/scripts/__tests__/handoff-sync.test.ts` | `bun test` | Validates `.claude/skills/handoff/SKILL.md` (`disable-model-invocation: true`, `## Definition of Done`, `## Quality Bar`, all 8 sections, `0600`/secrets rules, 0 always-loaded bytes via `activationSurface()`), and verifies disposable-HOME installation/discovery across **all 5 hosts**: `sync-claude` (`LINK_FOLDERS` links `skills/handoff` into `~/.claude/skills/handoff`), `sync-grok` (`--home-dir` reuses `~/.claude/skills/handoff`), `sync-codex` (`CODEX_HOME` links `skills/handoff`), `sync-agy` (`--home-dir` links `~/.gemini/config/skills/handoff`), and `sync-freehand` (`--home-dir` links `~/.freehand/skills/handoff`). |

---

## 8. Risks and Mitigations

| # | Risk | Mitigation |
|---|---|---|
| R1 | `$.command.run({ command: "clear" })` rejects, hangs, or fails to reset the session | Lead runs Section 4.1 probe (both `/probe-clear` and `turn.complete` → `clock.after`, 10 s `Promise.race`) before Phase 2; Outcome B fallback (guided `/clear` + `AbovePrompt` banner + auto-resume) stays wired as runtime degradation even under Outcome A. |
| R2 | Mod state survives `/clear` (no `session.start`) and loops infinitely | Synchronous reset on `session.end` (`reason: "clear"`), `follow($)` on `$.session.id()` drift, cooldown (3 turns + 2 min), and `MAX_AUTO_CHAIN = 3` cap without human input. |
| R3 | Two triggers fire together (e.g., pre-compact + English drift) and double-clear | Single-flight `inFlight` lock set synchronously; simultaneous triggers collapse into one handoff with merged `reasons[]`. |
| R4 | Hook ordering between `robin`, `workboard`, and `handoff` is undefined on `turn.complete` | Always read `$.robin.status()` and `$.workboard.plan()` inside `$.clock.after(50, ...)` after the `turn.complete` chain has settled; also avoids `$.command.run` rejection inside a hook (`index.d.ts:3078`). |
| R5 | `/clear` orphans running subagents or background shell commands, or clobbers user's typed draft | Idle gate copies Robin's `waiting` tracking (`BACKGROUND`, `run_in_background`, `task-notification`) + `backgroundTaskId` + `$.agent.list()` + `$.prompt.read()`; defers until fully idle and draft is empty. |
| R6 | Post-`/clear` `$.prompt.submit` drops or throws in a fresh session (which has no next `turn.complete`) | Retry via `$.clock.after` at `1 s` and `5 s`; if still failing, fire both `$.ui.toast` and `$.ui.notify` naming the exact handoff file path. |
| R7 | Handoff document leaks tokens, API keys, or `.env` values, or is world-readable on disk | Write via `umask 077` + `chmod 600`, instruct writer to omit secrets, and run deterministic `redactSecrets()` before writing. |
| R8 | False-positive language drift when user explicitly requests English or on a single-turn slip | Suppress drift counting when the user prompt explicitly asks for English, ignore `wait`/`skip` verdicts from `$.robin.status()`, require strong Robin counts (`words >= 15 && en >= 3 && en >= 2*es`) across 2 consecutive turns; if `robin` is disabled, stand down instead of duplicating a detector. |
| R9 | False-positive plan switch on `replace: true` plan refresh (51.3% of real calls) or board clear (`tasks: []`, `workboard/hooks/core.ts:270`) | Require `previous.length > 0 && next.length > 0 && idOverlap === 0 && featureTitleJaccard < 0.25` in `isPlanSwitch()`. |
| R10 | Clear runs without a valid handoff file (losing work or Workboard plan) | Validate all 8 headings + non-empty `Goal`/`Where work stopped`/`Next step` + `$.fs.exists(path)` before clearing; on failure, abort clear and keep the session alive. |

---

## 9. Open Questions for the User

1. **Manual `/handoff` packaging (Skill vs. Command):** Ship `.claude/skills/handoff/SKILL.md` (`disable-model-invocation: true`, `user-invocable: true`) or `.claude/commands/handoff.md`?
   - **Recommended: Skill** (native on all 5 hosts including Antigravity, 0 always-loaded/router bytes, follows `system-inventory.md:127` and `whats-new/SKILL.md` without rewriting repo rules; trade-off: FreeHand slash syntax for skills is `[unverified]` and `budget-snapshot.json` adds one `skillBodies` entry).
2. **Compaction limit `N` and firing point (`HANDOFF_COMPACT_LIMIT` / `HANDOFF_PRE_COMPACT_PCT`):** How should compaction-triggered handoff fire — `N = 2` pre-empted at 80% fill before compaction #2, `N = 1` pre-empted at 80% fill before compaction #1, or pure post-compaction count `N = 2`?
   - **Recommended: `N = 2` pre-empted at 80% fill after compaction #1 (with `compactions >= 2` backstop)** — honors `N = 2` (local baseline holds at 92.6% `S-ESES-MID` through compaction 1 then drops to 70.9% at compaction 2, with 52.7% of tokens past compaction 2) while avoiding reading a freshly compressed 15.7%-retention summary (`Compact-Bench`, `arXiv:2610.31710`).
3. **Default handoff document path:** Write to `~/.cache/poneglyph/handoff/<project-slug>/handoff.md` (mode `0600`, zero `git status` footprint in work repos) or `./handoff.md` in the repository root?
   - **Recommended: `~/.cache/poneglyph/handoff/<project-slug>/handoff.md`** (mode `0600`) by default, while `/handoff <path>` accepts an explicit path when an in-tree copy is wanted.

---

## 10. Operational Closure Runbook (v0.2.0 Hardening)

Implemented in `feat/handoff-mod` on top of the initial v0.1.0 delivery:
- **Implicit English prompt guard (`robin` `0.2.1` + `handoff` `0.2.0`)**: `RobinStatus.lastPromptLang` reuses `languageOf` on composer/bridge prompts (`promptLanguageOf`), preventing false-positive `english-drift` handoffs in sessions where the user writes in English.
- **Post-`/clear` cooldown fix (`handoff` `0.2.0`)**: `evaluateTriggers` requires BOTH `turnsSinceReset >= COOLDOWN_TURNS` (3) AND `now >= cooldownUntilMs` (120 s); `turnsSinceReset` starts at `COOLDOWN_TURNS` on fresh sessions and resets to `0` only on `session.end("clear")`, with `pendingClearFollow` preventing `followSession` from overwriting the armed cooldown.
- **Mechanical Workboard restore (`workboard` `0.5.1` + `handoff` `0.2.0`)**: `$.workboard.restore({ sessionId, ticket, tasks })` validates via `publish`, resets `planSwitchSeq`/`planCompletedSeq`, and flushes `save($)`/`refresh($)` on the next `prompt.submit`/`turn.start`/`tick`. `handoff` calls it automatically in `resumeAfterClear`, falling back to instructing `mcp__workboard__progress` only if restore fails.
- **Auto-clear circuit breaker (`handoff` `0.2.0`)**: on the first `$.command.run({ command: "clear" })` error/timeout/noop, `autoClearBroken` latches `true` for the process so subsequent handoffs enter the `AbovePrompt` banner immediately without burning 10 s.
- **14-day evaluation CLI (`.claude/scripts/handoff-report.ts`)**: run `bun .claude/scripts/handoff-report.ts --days 14` (or `--json`) to compare compaction depth, post-compaction-#2 token share, Robin drift/canary metrics, and `~/.cache/poneglyph/handoff/*.jsonl` runtime outcomes against Section 6.1.

### Rollout Checklist
1. **Run the Section 4.1 live probe** in an interactive Claude Code session (`claude --plugin-dir <tmp-probe>`) to verify `$.command.run({ command: "clear" })` (and optionally `reload-plugins`). If Outcome B holds, consider flipping the default in `readConfig` to `HANDOFF_AUTO_CLEAR=0` before merging.
2. **Apply the 3 pending shared-file patches on `main`** (Section 5: `.claude-plugin/marketplace.json`, `.claude/docs/harness-adapters.md`, and `.claude/scripts/lib/budget-snapshot.json` with `"handoff": 3908`).
3. **Sync and install updated plugins**: run `sync-poneglyph`, then reinstall/refresh `robin@poneglyph` (`0.2.1`), `workboard@poneglyph` (`0.5.1`), and `handoff@poneglyph` (`0.2.0`).
4. **Re-measure after 14 days**: run `bun .claude/scripts/handoff-report.ts --days 14` and check against Section 6.3 targets.
