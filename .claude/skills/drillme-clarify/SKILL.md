---
name: drillme-clarify
description: >-
  Pregunta al usuario, por rondas, solo lo que cambiaría un plan o una decisión, e
  incorpora las respuestas. Aplica junto a la skill de la tarea cuando la petición está
  abierta, mezcla varios encargos, deja huecos o invita a preguntar antes de seguir. Úsala
  para "planea cómo incluir todo esto", "analiza si hay gaps", "pregúntame lo que falte",
  "valida el plan", o una respuesta que elige opciones ("1, 2 y 5") de un plan anterior.
  Es la primera al empezar un ticket o una función nueva, antes de planificar o programar.
  No es para recomendar entre opciones ya claras.
disable-model-invocation: false
argument-hint: "[contexto o pregunta]"
---

# drillme-clarify

Settle with the user the decisions that are theirs and would change the plan.

## Definition of Done

- Each such decision is answered, or listed as open with what would settle it and what depends on it.
- The answers have changed every part they affect of the deliverable you may edit, tasks and checks included.
  With none, or in a read-only task, they are in the reply.
- No such decision: ask nothing, say nothing about it, and go on with the task.

## Quality Bar

- Someone who sees only the dialog can say what each option would give them.
- No question had its answer in the code, the files, the history or the web.
- More questions or rounds are not quality.

## Find the decisions

1. Read what the request touches. Look at where it belongs, why this approach, whether something smaller
   or nothing would do, what it touches, how it fails, and what the request leaves out: scope, existing
   data, going back, cost, who uses it.
2. For each doubt, complete to yourself: "if A, I would change ___; if B, ___". Same result → drop it.
   A fact → look it up. Only the rest are questions.

### Starting a ticket or feature

Before the plan and the first edit. Being sure is not a reason to skip a question: what gets rejected later is
what nobody noticed deciding.

1. Read the ticket, its comments and the closest code. Sketch to yourself the smallest change with what exists.
2. For each thing in the sketch that the ticket does not ask for (a new piece, format, limit, exclusion,
   permission or state rule), and each case the ticket leaves out, ask yourself what fails without it:
   - Nothing → leave it out.
   - The ticket or the repo settles it → cite the line.
   - Two reasonable outcomes → mark it (step 4). Who is left out, limits and states are never settled in silence.
3. If the project has its own design questions, test the sketch with them; do not recite them.
4. Mark each question by the harm of a wrong answer, not by your doubt, and write that harm next to the mark, as the
   user would suffer it: "🔴 Grave: si nos equivocamos, el cliente pierde sus facturas". Worst first, five at
   most per round:

   | Mark | When | Then |
   |---|---|---|
   | 🔴 Grave | Loses data, money, access or security, or means redoing a format, API or model | That code waits. "Decide tú" or a hedge leaves it open |
   | 🟡 Media | Part of the work is redone | Same round. "Decide tú" → the smallest |
   | ⚪ Leve | Changed in minutes and nothing depends on it yet | Never stops the work: do what you recommend and ask at the end |

5. The answers go in the plan, quoted and dated: the review will use them.

## Ask

- One round holds the questions that depend on no other open answer. The rest wait for the next one.
- Put a concrete case inside the question, and give each option as what the user would see, not as how it is
  built. A plan number or an earlier task explains nothing by itself.

  > Hoy la importación se para en el primer error. Si fallan 2 filas de 100, ¿qué quieres que se guarde?
  > - Ninguna (recomendado si vas a corregir y subir el fichero entero).
  > - Las 98 buenas: las usas ya y vuelves a subir solo las 2 corregidas.

- What you settle yourself and someone would notice later goes in a short list after the questions, each as
  "I will do X unless you say otherwise".

## Use the answers

- An answer in the user's own words often changes the plan, not just the option: look for the open decisions
  again before the next round.
- "Decide tú" → choose within the scope and say why. "No sé" → look for what would settle it; if it still
  depends on the user, it stays open. Neither one is an approval.
- The user did not understand → the question failed. Show one result they would see under each option.
- Stop when no open decision would change the plan. One that nobody can settle yet stays open and does not
  block the rest.
- A doubt that is easy to undo never stops the work, before or after starting: take the recommended option, note it
  and go on. With only doubts like that, start now. When you finish, ask those together: what you chose, the alternative and what changing it would cost.
- Any other doubt waits, and always one on deleting, publishing, sending, spending, security, data, money or anything
  🔴. Do the rest meanwhile.
