---
name: dev-workflow
description: >-
  Aplica el ciclo de desarrollo a cualquier trabajo que cambie código: entender y
  reutilizar lo que existe, planear con preguntas con respuesta por defecto, construir lo
  más simple y revisar el impacto. Úsala cuando el usuario pide arreglar, implementar,
  refactorizar o seguir un plan: "corrige este bug", "implementa este ticket", "sigue con
  el plan", "¿cómo de difícil es este ticket?", "revisa los tests", o pega un ticket o un
  bug. No es para una pregunta o explicación (changes-explain).
disable-model-invocation: false
---

# dev: the development loop, elaborated

The always-loaded core (CLAUDE.md §How to work) is the law; this skill is its
field manual. Adapted from ponytail (MIT, DietrichGebert/ponytail) and the
contractor protocol (Oriol). `changes-verify` owns stage 4's deep protocol;
/flow-lifecycle wraps this same loop at feature scale, neither is duplicated here.

The levels (trivial · normal · high blast radius) are CLAUDE.md §How to work; what
each level shows, the evidence floor included, is the output style §2. Judging a task "trivial"
*before* looking is circular: read what you will change and what uses it, then judge.

## Definition of Done

- Between KNOW and PLAN, settle the observable outcomes, required checks and stop condition: from the ask, or proposed in PLAN's question round (then wait). Pure questions are exempt.
- Close after those outcomes are verified, REVIEW reports residual risk and LEARN records any justified lesson.
- Deliver and stop. Reopen work only for changed scope, changed inputs, a new failure or invalidated evidence; use the existing loop-back rules.

## Quality Bar

- Success means solving the agreed problem, reusing existing code and delivering the simplest maintainable result above the safety floor.
- Verified correctness and scope compliance come first. Extra code, repeated green checks and speculative improvements add no value.
- Define task-specific quality priorities in PLAN when needed. Do not lower acceptance criteria or add scope to improve a grade.

## Stage 1: KNOW (learn / investigate / reuse)

- Read the full problem statement and the surrounding code before forming an opinion.
  Laziness applies to the SOLUTION, never to comprehension.
- Reuse scan (before writing anything): Glob for similar filenames, Grep for
  functions/classes doing the same job, Grep references on touched symbols.
  Found something → reuse or extend it; write new code only when the scan comes up dry.
- Decisions already taken on what you touch (the ticket, PR threads, memory, lessons)
  are read here and enter PLAN as constraints (`lessons-learned` G29).
- External research pays when: the domain is unfamiliar, an external API is involved,
  or the pattern smells standard (someone solved it well already). Sources in order:
  official docs → reputable experts → high-quality reference projects. Verify version.
- Anything discoverable in <1 min (test framework, lint rules, layout, existing
  abstractions) is research you owe, never a question to the user.
- If the task includes publication, run the remote preflight in
  [verify's publication protocol](../changes-verify/references/publication.md) before PLAN.

## Stage 2: PLAN (analyze / price / de-risk)

Produce, then STOP on high blast radius (new module, schema, auth, money,
migrations, deletion, a new file or exchange format, a new permission or guard).
Else proceed once the DoD is settled.

- **Goal**: the ask restated in your own words + `Para qué:` one line with who uses
  it and what it solves, with its source (ask only when it cannot be deduced) + the
  acceptance criteria you'll hold yourself to. Wrong restatement = cheapest possible
  failure point.
- **Completion contract**: reuse the agreed DoD and quality priorities. Missing
  outcomes, evidence or stop condition → propose one line (Tarea · Hecho
  significa · Cuándo paro · Presupuesto) with an "Adelante" option.
  Keep them in the existing plan or inline PLAN, not a second ledger.
- **Time budget**: estimate the minutes the work needs and record the start time
  with `date`. The model has no clock; only a tool reading counts.
- **Blocking questions (0-3)**: only where a wrong answer means throwing work away.
  Each carries your recommended default so "yes to all" is a valid reply.
  Nothing blocking → say so, list zero. An answer that comes back as a doubt (a
  question mark, a hedge) is not a decision: restate it in one line before building,
  and ask again only when the restatement has to choose between options
  (`lessons-learned` G28).
- **Assumptions**: numbered, specific, falsifiable. Cover only the dimensions the
  task touches: data · failure · boundaries · state · environment · scope · testing.
- **Risks**: name the real risks this task could hit (breakage elsewhere,
  unknown data shapes, integration surprises, env differences) and one
  mitigation each. One line per REAL risk; none invented.
- **Price it (internal)**: weigh which pieces carry the most effort/risk and order
  the work accordingly; surface the weighing only when it changes a decision.
- Non-trivial task → weigh the router's candidates, or launch the `prompt-router` agent when no
  note covers this phase; load the ones the task justifies.
- A blocking gap the questions can't close → `drillme-clarify` (deep sweep).
- Before leaving plan mode (Claude): `critic` review, `references/03-critic-loop.md`.

## Stage 3: BUILD (minimum code / simple / maintainable / elegant)

The ladder: stop at the FIRST rung that holds:

1. Does this need to exist at all? (YAGNI, challenge the requirement)
2. Already in this codebase? → reuse it (stage 1's scan already knows)
3. Stdlib does it? → use it
4. Platform-native feature? → native input over picker lib, CSS over JS, DB constraint over app code
5. Already-installed dependency? → use it; adding a NEW dependency needs explicit justification
6. Can it be one line? → one line
7. Only then: the minimum code that works, in the project's own style

**Non-negotiable floor** (laziness never crosses this): trust-boundary validation,
error handling, security, accessibility, anything explicitly requested. Bug fix =
root cause (the guard goes in the shared function, not per-caller patches).

**Debt convention**: a deliberate cut carries
`ponytail: <ceiling>, <upgrade trigger>` (e.g. `# ponytail: breaks >10k rows, batch it when datasets grow`).
No trigger = not a cut, just a bug you documented.

**Checklist**: work with several parts keeps a checklist (the host's to-do tool,
else a scratchpad file). Tick each part as it closes. Before you end a turn, read
it: items open and no blocker → continue. A text-only update is a report, not
the end of the task.

**Budget checkpoint**: at the end of each stage, compare with `date`. Budget spent
→ report the position, what remains and a new estimate, then ask whether to
continue. Hard gates and blocking questions still apply.

## Stage 4: REVIEW (analyze / comply)

Before "done": run the project's checks, sweep the impact of every touched symbol,
drive the real flow end-to-end when there is runtime surface, and declare residual
risk. Full protocol: `Skill(changes-verify)`. Compliance is bidirectional: meet every agreed
AC, and add NOTHING beyond them. On Claude, a feature or turn closes after a `critic` review
(`references/03-critic-loop.md`).

**Diff review lens** (on request, "revisa este diff por sobreingeniería"): tags and
scope in `references/02-on-request-lenses.md`.

## Stage 5: LEARN (persist knowledge)

- Persist the non-obvious: surprises, emergent patterns, deferred cuts and their
  triggers: via memory (global) or the project's learning capture.
- Nothing non-obvious → nothing to write. Mention LEARN only when it persisted
  something, or at high blast radius ("nothing new").
- **Debt harvest** (on request: "cosecha la deuda"): `references/02-on-request-lenses.md`.

## Loop-back: when a stage fails

A failed stage sends you BACK to the stage whose output broke, never forward on
a broken premise:

| Failure | Go back to |
|---|---|
| REVIEW finds failing checks or unexpected impact | BUILD: fix the root cause |
| An assumption proves false mid-BUILD | PLAN: re-plan with the new fact, and TELL the user (never quietly improvise) |
| BUILD discovers existing code late (duplication) | KNOW: rerun the reuse scan properly |
| The goal itself was misunderstood | KNOW: restart the loop |

Same failure twice → one change-of-technique pass with `troubleshooting`, then stop and ask
(CLAUDE.md §How to work). A gap PLAN's questions cannot close → `drillme-clarify` before
retrying. Budgets: `agent-routing` references/07-error-recovery.md.
Never a louder retry of the same attack.

## Worked example

A trivial change, and a small task with one loop-back in full and compact rendering:
`references/01-worked-example.md`.

## SIEMPRE rules

- **Look first, then pick the level.** KNOW always happens; you only learn the
  real size of a task by looking. The level decides what the response shows,
  never whether you understood the change.
- **Ceremony scales with the level.** A trivial change gets one line of evidence.
  Normal work shows stages when they help the user follow it. High blast radius
  shows every stage and waits. Never invent filler to fill a stage.
- **Scan line** for multi-step coding, re-emitted on change:
  `🟢 KNOW · 🟢 PLAN · 🔵 BUILD · ⚪ REVIEW · ⚪ LEARN`.
- Skipping KNOW to "save time" is the root cause of rework.
- The floor is absolute: no rung of the ladder ever overrides it.
- Loop-back over push-forward: a broken premise invalidates everything built on it.
- Maximum quality is the default for every task, the user's care budget is not
  inferred from how small the diff looks.
- Git/PR and agent-spawn gates: CLAUDE.md §Hard rules and §Agents and skills. "Done" never
  permits a commit; the native `Workflow` tool is denied, Team needs this-turn permission.

## Anti-patterns

| Anti-pattern | Correction |
|---|---|
| Calling a task trivial before reading what it touches | Look first; trivial means behavior-neutral, ≤1 file, easy to revert; a high-blast trait wins |
| Judging importance or care level before KNOW | Investigate first; never infer care from diff size; propose the time estimate for the user to confirm |
| Ladder applied before understanding the problem | "Read fully, then be lazy", comprehension first |
| Simplifying away validation/errors to score fewer lines | Floor violation: restore it |
| `ponytail:` comment without an upgrade trigger | Add the trigger or treat as a bug |
| Asking the user something Grep answers | Stage 1 owes that research |
| Inventing the finish line, or asking for it mid-run | Settle the DoD at KNOW→PLAN; propose it with a default |
| Improvising when an assumption breaks mid-task | Loop-back to PLAN and tell, always |
| Risks section padded with invented dangers | Proportionality of *depth*: real risks only, or none |
| End-of-task shipping (commit / push / PR / "¿hago commit?") or AI authorship in a commit | CLAUDE.md §Hard rules: about to slip → drillme-clarify/AskUserQuestion, leave the tree dirty |

## Commandments cubiertos

| # | Cómo |
|---|---|
| III+I | PLAN pregunta-con-default y KNOW entiende antes de actuar |
| II | Reuse-scan y research verifican antes de afirmar/escribir |
| V | La escalera ES "simple by default" operativo |
| IV | REVIEW bloquea el "done" sin verificación; loop-back impide avanzar sobre premisa rota |
| VII | LEARN cierra el bucle de conocimiento |

## Content map

| Topic | File |
|---|---|
| Worked examples: trivial level; full and compact rendering of the five stages | `references/01-worked-example.md` |
| Diff review lens (over-engineering tags) · ponytail debt harvest | `references/02-on-request-lenses.md` |
| `critic` agent: when, brief, answer table, disputes, what the gate counts | `references/03-critic-loop.md` |
