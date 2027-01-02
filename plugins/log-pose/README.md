# Log Pose

Native Claude Code mod that replaces Poneglyph's async `prompt-router.ts` hook on Claude. One
Sonnet call (`low` effort, 8 s timeout) per typed prompt, before the model starts, returns the
dictation fixes, up to three skill candidates and three labels. The labels pick the reasoning
effort of the turn's main steps (Opus 5.6 and Fable 5.2, `MAIN_MODELS`).
Codex and Grok keep the hook.

## Who does what on Claude

The note keeps the tag `<prompt-router>` because the doctrine, the hooks and the logs read it.

| Piece | Role |
|---|---|
| Log Pose (this mod) | The router: skills, dictation fixes and effort for each typed prompt |
| `prompt-router.ts` hook | Its stand-in while the mod is off or failing; the only router on Codex and Grok |
| `prompt-router` agent | Launched by the main model when a new phase starts mid-task |

## Load

Requires Claude Code **2.1.299** or later: since that build `turn.start` also fires for
subagents, and the mod skips those turns. The mod API is early access.

Poneglyph's root `.claude-plugin/marketplace.json` lists the mod. Enable `log-pose@poneglyph`
in the machine overlay, run `sync-poneglyph`, then `claude plugin install log-pose@poneglyph`.
For a single session: `claude --plugin-dir /absolute/path/to/poneglyph/plugins/log-pose`.
The marketplace is this repo's folder, so the installed mod runs from here: a saved edit reaches
every new session, and an open one after `/reload-plugins`. Work on a copy and move the files
over once the tests pass.

While the mod is enabled and installed and `<config>/agents/prompt-router.md` exists, the hook
stays silent (`modRoutes`). It takes over again for the session once the mod's last three calls
failed (`modFailing`). Disable the mod in the overlay and sync to return to the hook.

## How it decides

- **Prompt.** Built in memory from the synced router agent (its intro and the `fixes:`,
  `process:` and `skills:` sections, plus the glossary and catalog) and the mod's own `LABELS`,
  `REPLY_LINE` and `EXAMPLES` in `hooks/core.ts`. One rule source for skills and dictation. If
  the agent loses a section, the mod falls back to the agent body plus `RUBRIC` and logs
  `prompt: "fallback"` on the session row.
- **Reply.** Keys in order: `task`, `fixes`, `process`, `skills`, `difficulty`, `uncertainty`,
  `continuity`. The labels go last: placed first, they made Sonnet drop skills on follow-ups.
  When Sonnet writes a corrected object after the first one, the last parsable object wins.
- **Dictation.** A fix counts only when `meant` is a glossary term or a catalog name and `heard`
  sounds like it, one of its variants or, for a catalog name, one of its parts of 4+ letters
  (`landsOn`, `soundsLike`: Spanish sound folds plus Levenshtein, 0.6; a sound key of three
  letters or fewer needs an identical key, so `PRO` no longer lands on `PR`). A fix said twice is
  kept once. The hook uses the same filter.
- **Note.** Each candidate line ends with what the skill does: the first sentence of its catalog
  description (`purposeOf`, 160 characters). The main model sees skill names only; without it,
  Opus declined `analista-decisiones` for a career question 3 of 3 times, judging the name, and
  took it 3 of 3 with it. The hook writes the same line.
- **Effort.** Every prompt runs at `high`; only one labelled easy and clear drops to `medium`
  (`MATRIX`), and the mod never picks `low` or `max`. Easy is one fact to look up, a status check or
  a mechanical step with nothing to decide; writing any code or test, or judging something, is at least normal. Hard × unclear becomes `xhigh` only on a
  same-task follow-up whose last typed turn ran at `high` or `xhigh`, or by the override. A follow-up is labelled with
  `<last-turn>` in view (the previous main turn's level, steps, tool calls, whether it was
  interrupted and the end of its answer; a task notification's turn does not replace it), so Sonnet rates the work still left: it lowers the
  level after a hard turn that ended, and holds it when the hard part is still open. Continuations (`sigue`, `ok`, `vale`…) and prompts that did not come from
  the composer or a bridge keep the last level without a call, and so does another agent's message
  that reached the composer (`fromPeer`: Agentic OS's header, also when a paste holds it whole); its
  words never count as the user naming a model. A session level other than
  `medium` or the model's default is a floor, read from the settings until a step names it; when it overrides the
  mod's level, the note names both and one toast per session says so. The mod rewrites `effort`
  on every main step of a `MAIN_MODELS` model; subagents and other models are untouched, and on a session with another model the note says nothing about effort (`isManaged`). Each
  of those models needs its own level in `settings.global.json` `modelSettings`, read for the
  session's model. It is `high` on both (`MAIN_DEFAULTS`): turns without a decision run at it, and
  the mod lowers or raises it. A typed `/effort high` equals the default, so it is no floor.
- **Over a running turn.** A prompt typed while a turn runs keeps that turn's level and gets its
  own dictation fixes and skills. The same skill is not named again until 10 typed prompts after it
  was last suggested (`REPEAT_AFTER`), and `drillme-clarify` never is: the work is already under
  way. Read blind against decoys, 37 of 44 of these suggestions fitted the prompt and 4 of 40 decoys
  did (2026-12-29). Its row is a `submit` with `mid: true`.
- **What is not suggested.** A skill already loaded, under its bare or prefixed name, by the Skill
  tool or typed as a command, and one the prompt orders (`/handoff`). A path (`docs/handoff.md`) is no order.
- **Workers.** In a session Agentic OS launched for another agent (`AOS_PARENT_ID`), the note
  drops `dev-workflow` (`WORKER_SKIPS`): the orchestrator's brief fixes method and checks. The hook fallback (`modFailing`) does not filter them.
- **Session.** After `/clear` or a resume the process goes on under a new id with no
  `session.start`; the mod sees the new id on the next prompt and drops the old conversation's
  loaded skills, previous prompt, decision and override.
- **Override.** The model calls `mcp__log-pose__set` with a level, or `auto`, when the mod
  picked the wrong one; it applies from the next step of the running turn.
- **Marks.** A prompt that starts with `+` runs its turn at `max` and loses the mark; one that
  starts with `_` is left to the `use-haiku` mod (better-claude), which runs it on Haiku. A `+`, or
  a `_` that use-haiku moves, makes no call and adds no note, and the next unmarked prompt is
  classified as usual. `++` and a number after `+` (`+1`) are plain text; reminders the desktop
  puts ahead of the text do not hide a `+`. `_` follows use-haiku's own rule (raw text, `__`
  excluded, `_1` a mark), so Log Pose skips only the turns that mod moves: a desktop `_`, behind
  its reminders, is classified. Typed while a turn runs, a mark
  is ignored. A `_` turn gets no level from Log Pose.
- **Slow-command note.** Claude Code asks for faster commands after a slow one. The note is left out
  when every slow Bash command since the last one could only wait: a wait and, at most, quick reads
  of what it left (`onlyWaits`). With work of its own in the command it stays.
- **Reloaded plan.** A plan file that comes back after a compaction opens with its age and the
  prompts written since it was saved (`stalePlanNote`).
- **Phase hints.** The session's first two `web-fetch` agents pass. The next one, any other
  main-loop `Agent` call and a `delegate.ts` launch, in a session without `delegate` loaded,
  is refused once with a line naming the skill (`phaseHint`); the repeated call passes. A `prompt-router` launch is exempt. Hints
  were followed 3 times in 13 before the block (0.3.5). The doctor's Skills row counts the refusals
  from the transcripts. The same hint names `natural-writing` at the first `git commit`, `gh pr
  create|comment|review|edit` or `gh issue create|comment|edit` of a session (`writesText`), read statement by
  statement, so a text that only names them does not count (`statements`). A commit that writes no new text, a throwaway repo (one in a temp folder or just made with `git init`) and a subagent's call pass. Replayed
  over 21 days: 26 refusals in 107,416 shell calls, 2 of them in throwaway repos.
- **Agent guards.** An `Agent` call on Opus or Fable is refused unless the user's prompt names one of
  them ("no uses Opus" does not), and so is `Explore` or `Plan` without a model, which would run on Opus (`tierBlock`). When the
  prompt asks for headless agents (not "sin headless" nor a headless browser), the first in-process
  agent is refused with the `delegate.ts` route and the repeat passes (`headlessBlock`). An answer given in a question dialog does not count as naming a model.
- **Plan check.** The first `ExitPlanMode` of a plan is refused with `PLAN_CHECK`: contrast it with the
  code, logs, history and PRs, look for what it loses, get a second opinion when the blast radius is
  high, and open it with one screen. The repeat passes, and so does a new version after the user
  turned it down; an approval makes the next plan a new one. Each refusal is a `guard: "plan"` row.
  Where `/plan` opens a sidebar, the plan never calls `ExitPlanMode` and is not checked, unless a
  settings or plugin `hooks.json` matcher names that tool.
- **Memory.** `<past>` holds the three most similar earlier prompts from
  `<config>/router-memory.jsonl` (rebuilt every 6 h by the hook's `memory.ts --build`): the
  skills used for each and, after `declined:`, the ones a `Router:` line turned down and the turn
  did not load within two hours. The note now asks only for the skills that are loaded, and a
  skill left unnamed is not learned as declined. A skill first called after the turn's first
  edit is not learned for that prompt.

## The Router line in the chat

Each voice is drawn by the mod responsible for it: the `Router:` lines Claude writes to answer
this mod's note are the router's, so this mod draws them. The run of `Router:` lines that opens a
reply block (outside code; a quoted `> Router:` line never matches) leaves the text and opens the block in a blue (`suggestion`)
box titled «ROUTER», one line per candidate. The text below goes down the chain as it came, ⏺
included, so robin, vista and the engine keep their own gutters whatever the order of the mods;
the box takes the ⏺ only when the block held nothing but the Router lines. A `Router:` line further down stays text, so a reply is never
reordered.

## Logs

| File | Contents |
|---|---|
| `~/.cache/poneglyph/log-pose/<session>.jsonl` | session, submit (with `skip` when no call, and `why` when the call failed), other (another origin), step, override, hint (`blocked`), guard (a refused agent or plan), complete and end rows, appended when a turn or the session ends |
| `prompt-router.log` (the hook's resolved `learned/` folder) | one `via=mod` line per call, the hook's format plus `floor`, `read` and `write`; `effort` is the mod's own level. The folder follows `$.session.root()` on each prompt: the desktop app starts the CLI in `~/.claude/spares/` and moves it, so a log fixed at `session.start` missed the project and the hook routed a second time (a `cwd` row marks the move). The classifier gets what the user typed (`typedText`): a session without a folder carries the app's 4.4 KB `<system-reminder>` ahead of the prompt in the same text, and the 3000-character cut dropped the question. `timeout` is a call that ran to the limit; a call cut sooner (Escape, a newer prompt) is `superseded`, which `modFailing` ignores |

## Tests and eval

```sh
bun test ./plugins/log-pose/tests/core.spec.ts
bun test ./.claude/hooks/__tests__/log-pose-parity.test.ts
claude plugin test plugins/log-pose   # native.test.ts: bun cannot load claude-code/testing
```

The parity test keeps the mod's copies of the hook's parsing, note and memory code equal to the
hook's. The classifier eval is `.claude/evals/log-pose-v3.ts` (`LOG_POSE_EVAL`, `LOG_POSE_MODEL`,
`LOG_POSE_EFFORT`, `LOG_POSE_TIMEOUT`, `LOG_POSE_PROMPT=fallback` select the arm) scored by
`log-pose-v3-score.ts`.
