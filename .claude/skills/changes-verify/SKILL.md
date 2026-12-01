---
name: changes-verify
description: >-
  Control antes de dar por hecho un cambio en código que se ejecuta: checks del proyecto,
  barrido de lo que usa el código tocado, el flujo real de punta a punta y el riesgo
  residual. Úsala para "¿estás 100% seguro?", "¿no hemos roto nada?", "pega un repaso
  antes de mergear", "haz una prueba en local", "verifica el cambio". No es para revisar
  la PR de otra persona (pr-review).
disable-model-invocation: false
---

# verify: the pre-done gate

Makes "done" mean verified. It executes the dev loop's REVIEW
stage (CLAUDE.md §How to work); `flow` (review phase) invokes it for the happy-path E2E row.

For authorized publication, read [the publication protocol](references/publication.md)
in KNOW. It coordinates local checks, candidate CI, and verified integration.
A claim resting on a file, symbol or route existing →
[existence checks](references/existence-checks.md): what the tools do NOT prove.

## Definition of Done

- Derive the applicable checks and expected outcomes from the agreed task and affected surfaces before verification.
- A passing result requires the applicable protocol below, evidence for the checked inputs and a residual-risk report.
- Failed or unavailable required checks return the task to repair or a reported blocker. After a passing report, return to the caller; rerun only for changed inputs, new failures or invalidated evidence.

## Quality Bar

- Success means checks that prove the requested behavior, an accurate impact sweep and honest claim status.
- Reuse valid evidence for unchanged inputs. Repeating green checks adds no value; omitting required checks cannot earn a pass.

## Anti-trigger (proportionality)

Doc- and test-only diffs with no runtime surface get the project suite, not
the full protocol; text no code, test or agent reads may say why no check applies.
The gain is on runtime surface (product code, hooks, CLIs, UI).

## The 4-step protocol

### 1. Project checks

Run the project's check command, from the project CLAUDE.md §Commands/Verification
(Poneglyph: `bun test ./.claude/`; a Vite/React repo: `tsc && vitest`; a Django
repo: `pytest`). Types and lint included when the stack has them. In a shared work
repo, scope the checks to the changed files unless the user asks for the full suite
(CLAUDE.md §Hard rules).
Failure → diagnose, distinguish baseline/infrastructure defects, and rerun. Neither
defect counts as a pass; 0 tests executed or skips counted as passes is **NOT PROVEN**. Never manipulate a
check to make it pass (Cmd IV). Run the checks over the **whole** changed set, not
only the files you remember touching, and never trust a delegated agent's "clean"
report (`Skill(lessons-learned)` G2/G6: a merge gate red is never a nit).

**Canary** for a behavior change: break the changed line, see a test go red, restore,
see green; repeat if flaky. No red: the suite misses the change; add the
test first. Copy counts from saved output, never retype; each claimed rule names
the test that ran it, or it is "not verified".

### 2. Impact sweep

For every touched symbol/component, enumerate what ELSE uses it, Grep
the symbol, then Read the hits, and name the affected files/screens/flows. This is the
"¿dónde más se usan estos badges?" question, asked proactively instead of by the
user. A shared symbol changed without its usages checked is not verified.

### 3. Drive the real flow (runtime surface only)

Execute the affected flow end-to-end and OBSERVE the output, run, don't predict;
a green suite is a hypothesis about the flow, not the flow:

| Surface | How to drive it |
|---|---|
| CLI/script | Run the real command with a realistic input |
| Hook | Feed it a real stdin payload; check stdout/exit code |
| API endpoint | Real request (curl/httpie) against the dev server |
| UI | The affected screen: user screenshots when the browser connector is unavailable |

### 4. Residual risk report

Close with per-claim status: never a bare "hecho":

```
Verify: <check command + copied counts> · canary: <line broken → test red | n/a> · impact: <symbols → usages checked> ·
flow: <driven + observed | n/a (no runtime surface)> · residual: <what was
deliberately NOT tested and why | none known>
```

Claims are labeled: verified (observed first-hand) / probable (inferred, say
from what) / not verified (say why). Name the failures that predate the change (the
baseline). "Verified" on a high-blast-radius change needs a `critic` feature review
whose verdict is PROCEED, or REVISE with every finding applied. For flow, record
final-input results using the [verification contract](../../docs/flow-contract.md)
before HU closure.

## SIEMPRE rules

- Never report "completed" with a failing check (Cmd IV).
- Cost scales with blast radius: trivial diff → step 1 only; shared-symbol or
  runtime change → all four steps.

## Commandments cubiertos

| # | Cómo |
|---|---|
| IV | Es el gate: checks reales + flujo real antes de "done"; prohibido manipular tests |
| II | Ejecutar y observar > predecir; claims con status explícito |
| I | El barrido de impacto entiende el blast radius antes de declarar cerrado |
