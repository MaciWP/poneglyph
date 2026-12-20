---
parent: pr-review
---

# Core criteria (stack-agnostic) + project extension point

Weights: **Critical ×10 · Major ×5 · Minor ×1**: `Score = 100 − Σ(count × weight)`, floor 0.
Verdict: APPROVE (0 critical, ≤2 major) · NEEDS_CHANGES (0 critical, >2 major) · BLOCK (≥1 critical).
Consequence floor, above the counts: a required AC left `✗` (`02-ticket-trace.md`) or a red merge
gate forbids APPROVE whatever the major count says. The verdict follows what merging would do,
not how many rows the table has. This file owns the thresholds; no other file restates them.

## Core criteria (apply in every repo)

| # | Criterion | Typical Critical | Typical Major | Typical Minor |
|---|---|---|---|---|
| 1 | **Correctness** | Logic bug on the happy path; data loss; broken contract consumers depend on | Unhandled edge case real usage will hit; wrong error semantics | Misleading naming that hides intent |
| 2 | **Tests** (requisito 9.1) | Project checks FAIL on the branch; test manipulated to pass (asserts weakened, skipped without reason) | New behavior without any test where the project's test-policy expects one; tests that don't exercise the change | Test naming/placement off-convention |
| 3 | **Security** | Hardcoded secret/credential; injection vector (SQL/XSS/command); authz check removed or bypassed | Input from a trust boundary unvalidated; sensitive data logged | Overly broad permissions defaulted |
| 4 | **Style & conventions** | none (style is never Critical) | Violates a documented project convention (linter rule, naming standard, architectural boundary), or an unwritten one that ≥90 % of ≥5 sibling cases follow, counted with `git grep` over the repo (cite the count) | Inconsistent with surrounding code; decorative comments |
| 5 | **Scope** | Unrelated destructive change smuggled in (migration, deletion) | Diff includes changes unrelated to the ticket/purpose, or changes you can show it does not need (score the needless change, not the test volume) | Opportunistic refactor mixed into the diff without mention |
| 6 | **Maintainability** (`05-lens-maintainability.md`) | none (never Critical on its own) | God class, cyclomatic > 10, duplicated block, a new abstraction with one caller; behaviour the repo, stdlib or an installed dependency already provides (cite the hit); a responsibility the goal does not need | Long function, magic values, deep nesting |
| 7 | **Performance** (`06-lens-performance.md`) | Query inside a loop on a request path; sync I/O in a handler | Unbounded list or collection; sequential awaits in a loop | Missing compression or cache on a cold path |

## Project extension point

Before scoring, look for project-specific criteria and LAYER them on top of the core
(they can add rows and re-classify severities, never remove core rows):

1. `REVIEW.md` at the repo root and next to the changed paths: what counts as a failure there,
   paths to skip, the nit limit and the depth (`07-depth-and-verification.md`).
2. The repo's own review rules: `.claude/rules/*review*`.
3. The repo's CLAUDE.md conventions sections.
4. Stack signals (e.g. Django → query optimization / migrations / serializers; React →
   hooks rules / state boundaries / i18n), only when the repo documents them; do not
   import another project's taste.

Declare which extension source was used (or "core only, no project criteria found").
