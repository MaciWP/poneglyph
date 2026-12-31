---
name: lessons-learned
description: >-
  Lista corta de errores reales que se han repetido en varios proyectos, cada uno con la
  comprobación que lo evita. Se usa al escribir o revisar código y para apuntar un error nuevo. Úsala
  para "¿estamos repitiendo errores del pasado?", "usa las lessons learned", "pasa las
  lecciones", "apunta esta lección", "que no vuelva a pasar". No es para guardar una
  preferencia o un dato del proyecto (la memoria).
disable-model-invocation: false
---

# lessons-learned

Mistakes that already cost a rejected PR or lost work, in any repo.
A stack-specific or company lesson goes in the private addon. It is optional: read it only if this
machine or project turned it on. Rules that always hold live in CLAUDE.md and are not repeated here.

## Definition of Done

- Review: each lesson that applies was checked in the code, before the verdict, and says what it showed.
- Capture: one row that passes §Add, or "no new lesson".

## Quality Bar

- A lesson counts when it finds or rules out something in this change. Naming its number does not.

## While writing code

During planning, match the operations below and the decisions in the ticket to their checks.
Before editing, find the actual callers and the nearest working example. Use the private addon's checks
alongside these where enabled. Run the relevant checks as you implement and again on the final diff.

Record one result per applicable check with its id and location. A finding needs evidence of the failure,
a clear result needs the test or code path checked, an exception needs its reason. Anything else is pending.
One cause may have several affected sites. Verify each, then report it once with all locations.

| If the change… | Check |
|---|---|
| **C1** calls something that can fail | Cause the real failures: bad input and the other side down. The error is visible; it never looks like success or an empty list |
| **C2** writes data under permissions or states | One allowed and one forbidden attempt per entry point; the forbidden one changes nothing. List the allowed states, not the blocked ones |
| **C3** changes a field, a default, a constraint or a key | Old records and work already in progress, with local data. Say what has to be counted in production before deploying |
| **C4** adds tests | They fail without the fix, do not depend on order or on this machine, and their mocks have the shape of a real response. Say how your run differs from CI |
| **C5** sorts, pages, compares or takes "the first" | Explicit order with a unique tie-breaker; 0, empty, null and letter case |
| **C6** loops over stored rows | Relations are loaded before the loop and writes go in batches: the same number of queries with 2 rows and with 10 |
| **C7** computes or validates something that exists elsewhere | One definition when both mean the same. Form and server accept the same values |
| **C8** waits or retries | The worst case fits in the time the caller waits. Try a slow answer and one that never comes |
| **C9** deletes or moves files | A symlink and a failed copy, tried in a temporary folder: the original survives |

## Working and reviewing

| Lesson | Check |
|---|---|
| **G1: Convention from a small sample** | Count both forms across the whole repo before asking for one |
| **G2: Trusting a report** | Read the real diff, `git log` or the published reply, not what an agent, note or memory says |
| **G3: Code recovered from a stash or old branch** | It brings back defects already fixed: run this list over it too |
| **G4: Fixing only the line named** | Look for the same problem in the whole file and PR before replying |
| **G5: Team preference against old code** | What the team has asked for wins; the old form is legacy |
| **G6: A red merge check called a nit** | It blocks: never approve while it is red |
| **G7: Timeouts that travel together** | One was raised: find every other limit in the same flow |
| **G10: A line that exists is not a fix that works** | Run the new tests on the code before the fix: if they pass, they do not test it |
| **G19: A gap in the ticket found late** | Say in the first plan what is missing and which requirements you inferred |
| **G20: Long literal copies by a cheap agent** | Use the mid tier, and compare the size with the source |
| **G21: Git changes hidden in a measurement** | Read the base with `git show <ref>:<path>`; never a stash or checkout inside the command |
| **G22: Green here, unused there** | On work across repos, find where the consumer really calls it, or say that was not checked |
| **G23: A validator that cannot see the file** | It walks an index: register the new file and look for it in the output |
| **G27: A design with no purpose** | Open the plan with who will use the result and for what, and the source of that |
| **G28: A doubt taken as a decision** | An answer with a question mark or a hedge is restated in one line before building on it. A recommended option says what you read or ran to back it |
| **G30: "That goes in another ticket", promised in a review thread** | Draft that ticket the same day |
| **R2: Copied block** | Read it again for names, keys and comments of the original |
| **U1: Same structure, different design** | List every visible element of the mockup and check each one |
| **U2: Unknown shown as false** | Missing data has its own state, `-`, never "no" |

## Add

1. Read the table first: if the lesson is there, extend that row. Never two for one cause.
2. It needs a real incident, that the model repeats without being told, and that can happen in any repo.
   Only one repo: that project's rules, or the private addon if it is a company repo. A hook or a test that prevents it is better than a row.
3. The incident goes in [evidence.md](references/evidence.md). No names, clients, keys or tickets; the
   user reads the text before a company lesson is moved here.
4. For a missed incident, first distinguish missing knowledge, missed selection, a wrong judgement
   and a scoring error. Save a failing example, a corrected one and a variation with different names.
   Prefer an executable regression test. Keep private cases outside this repo.
5. If CLAUDE.md or a check now covers a row, remove that row.

## Numbers

Other files cite them, so they are never reused. Now in CLAUDE.md or the output style: G9, G11, G24, G25, G26, G29,
G31 and R1. Retired: G8 and G12 to G18.
