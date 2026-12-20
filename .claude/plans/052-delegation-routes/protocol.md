# 052 · Paired test protocol (step 2)

Fixed on 2026-12-17, before any paid run. Approved budget: 6 tasks × 3 routes, hard cap $5.
The user skipped the no-cost screening (step 1) and asked for realistic tasks.

## Routes and pinning

| Route | How it runs | Model | Effort |
|---|---|---|---|
| A | `Agent` tool, `subagent_type: Explore`, `model: haiku` | Haiku 5.5 | low |
| B | `bun .claude/scripts/delegate.ts --role <role> --effort low` | Haiku 5.5 | low |
| C | `bin/aos create --harness claude --location repo:poneglyph --model claude-haiku-5-5 --effort low` | Haiku 5.5 | low |

Every route gets the same task text, word for word. Role for B per task: `code-explorer` (T1, T2, T4, T5; T4 with
`--allow-ro-bash` is not needed), `web-researcher` (T3), `doc-reader` (T6). Route D (router) is out of the matrix: it
does another job and is compared from its run log.

## Metrics per run

Cost (USD), tokens by billing class (input, cache write, cache read, output), first context, turns, wall time,
returned report size in bytes (what the Lead reads), failure or relaunch, score against the key. A metric a route
does not expose is a declared gap, never an estimate.

## Tasks and answer keys (keys fixed before running)

Common suffix for every task: "Read-only. Answer in at most 200 words and cite file:line for every claim."

| Id | Kind | Task | Key (points) |
|---|---|---|---|
| T1 | Wide sweep | In `.claude/` TypeScript files (exclude `__tests__/`, `skills/synced/`, `evals/private/`), find every remaining reference to the removed `critic` agent and say whether each is a live dead reference or intentional. | K1 `scripts/sync-claude.ts:837-839` `RETIRED_LINKS` is intentional; K2 `evals/run.ts:86` "consistency-critical" is a false positive; K3 no live dead reference remains. 3 pts |
| T2 | 3-file read | From `.claude/scripts/delegate.ts`, `.claude/scripts/lib/delegate-roles.ts` and `.claude/hooks/lib/paths.ts`: what are the batch and inline limits, what happens when a read-only role changes the git tree, and where is `delegation.log` written? | K1 `MAX_BATCH_TASKS=20`, `MAX/DEFAULT_BATCH_CONCURRENCY=5`; K2 `INLINE_BYTE_LIMIT=4096` (+ preview 40 lines); K3 new `git status --porcelain` lines are prepended as a `WARNING` to the answer, nothing is reverted or failed (`delegate.ts:356-358`); K4 `<root>/.claude/learned/` when git-ignored, else `<configDir>/learned/<slugged root>/` (`paths.ts:38-41`). 4 pts |
| T3 | Web research | Does the official Claude Code changelog for versions 2.1.349 to 2.1.351 mention any change to `WebFetch` or the built-in `web-fetch` agent? Quote the line and give the source URL. | Scored after the run against the cited primary source, which the Lead checks once: K1 correct yes/no; K2 exact quote; K3 primary URL. 3 pts |
| T4 | Second opinion | Review `launchesScout` and `launchesDelegate` in `.claude/scripts/lib/read-calls.ts`: list the realistic delegations they fail to count. | K1 `Agent` with another or no `subagent_type` (general-purpose, web-fetch, claude-code-guide) is not counted; K2 a task text with `;`, `|` or `&` before `--role` breaks the regex; K3 a newline or `\` continuation before `--role` breaks it. 3 pts |
| T5 | Call graph | Which non-test files call `learnedLog`, and with which log file names? | K1 the 12 call sites in 11 files; K2 the 10 names (`design-file-hints`, `haiku-brake`, `prompt-router`, `canary`, `instructions-loaded`, `turn-nudges`, `clear-hint`, `factory-gate`, `loop-guard`, `delegation`); K3 `delegation-report.ts:253` takes the name as a parameter. 3 pts (K1 needs ≥10 sites) |
| T6 | Doc read | Read `.claude/plans/051-scaffolding-audit/screening.md` and return the ranked candidates with one line each, and the C-READS figure it reports. | K1 the 4 candidates in order (Vista hint, `hooks.md` 22.6 KB, mandatory delegation, `Router:` line); K2 C-READS 14 % (7/50); K3 excluded: `security-gate`, `CLAUDE.md` + style. 3 pts |

## Execution and scoring

- Read-only tasks only; `git status --porcelain` snapshot before and after the matrix. Stop only sessions this test
  created.
- Order: cells are launched per route in parallel (A: one message; B: background shells; C: two sessions at a time,
  the machine has ~1.4 GB RAM free). Cache warm-up favours later runs within a route; declared, not corrected.
- Outputs are saved under neutral labels (`out/<task>-<x|y|z>.md`, mapping in `out/map.json`) and scored against
  the keys before opening the map.
- One run per cell shows only gross differences. Results report cost per completed task (score ≥ 2/3 of points).
- Budget: stop launching when the measured spend reaches $4.50.

## Deviations recorded after the run

- This file sat inside the repo while the runs read it: route C read the T4 key (cell voided) and the T5 grep for
  `learnedLog` returned the T5 key line on every route. Next time keep keys outside the working tree.
- T5 ran as "Which non-test files under .claude/ call learnedLog…" (scope added) on all three routes.
- Order was not rotated: each route ran its cells in parallel.
- Scoring was not blind: the Lead scored each output knowing its route; `out/` and `map.json` were not used.
