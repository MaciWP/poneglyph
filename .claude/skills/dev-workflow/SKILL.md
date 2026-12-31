---
name: dev-workflow
description: >-
  Método para trabajos de código grandes: escribir un plan con partes comprobables, repartirlo entre
  varias sesiones sin que choquen y retomarlo otro día. Úsala cuando el trabajo ocupa varias partes o
  sesiones, o ya tiene un plan: "sigue con el plan", "retoma lo de ayer", "reparte esto entre tres
  sesiones", "planea esta migración", "implementa este ticket de principio a fin". No es para un arreglo
  o cambio pequeño, revisar tests, una pregunta ni una explicación.
disable-model-invocation: false
---

# dev-workflow: work too big for one sitting

CLAUDE.md §How to work holds; this adds what it leaves out.

## Definition of Done

- Every part of the plan is closed by its own check, or listed as open with what blocks it.

## Quality Bar

- Another session could go on from the plan alone. A longer plan or a second list of the same tasks adds no
  value.

## KNOW

- If it ends in a push, PR or merge, look first at what the remote requires: protected branch, checks,
  approvals. Being an admin does not lift them.
- Before merging, the green checks belong to the latest commit of the PR. Afterwards, confirm on the remote
  that it is merged.
- Check the facts of a plan or ticket against the code before building on them. One is false → correct the
  plan and tell the user, even if the rest still works.

## PLAN

One file holds it: the plan the user already has or approved, or `.claude/plans/NNN-slug/plan.md`.

- It says: goal and what done means, what stays out, what the user decided (quoted, with date), the parts
  with their state and check, risks, and the next step. Your proposals go apart.
- An answer that comes back as a doubt is not a decision: say how you read it, and ask again only if it
  leaves a choice open.
- In a company repo `.claude/plans/` stays out of Git: unless already ignored or tracked, add it to the
  file that `git rev-parse --git-path info/exclude` returns.

## Split between sessions

- One file per session in `.claude/plans/NNN-slug/`, wherever the plan is: outcome, files it owns, what it
  needs from the others (or "nothing") and how to check it. Only the coordinating session edits the plan.
- A file that two of them need belongs to one, which also makes the other's change. Warning both to be
  careful is not enough.
- Opening the sessions and reserving files: `Skill(aos-messages)`.

## Build and resume

- "Sigue con el plan" covers every open part: go on until none is left or something blocks.
- A part closes when a check beyond the tests you just wrote for it has passed. Update the plan then, not at
  the end.
- On resume, do not redo a closed part. Reopen it only if its evidence no longer holds.
- A deliberate shortcut in the code carries `ponytail: <ceiling>, <when to upgrade>`.
