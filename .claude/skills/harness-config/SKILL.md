---
name: harness-config
description: >-
  Diseña, revisa y arregla la configuración de los arneses de agentes (Claude Code, Codex, Grok,
  agy, FreeHand, dsh): CLAUDE.md, AGENTS.md, skills, reglas, estilos, hooks, mods, agentes, MCP,
  plugins, ajustes y permisos. Mira qué piden hoy los modelos y qué opciones son nuevas, hace el
  cambio mínimo y lo prueba. También pone al día. "crea una skill", "mejora mi CLAUDE.md", "hazme
  un mod", "¿esto se puede hacer en Codex?", "qué hay de nuevo". No es para redactar un prompt
  suelto: prompt-design.
---

# harness-config

One pattern to consult, review, create, change, turn off or delete any piece of an agent harness, and to
catch up with what is new. Harnesses: [Claude Code](references/claude-code.md),
[Codex](references/codex.md), [Grok Build](references/grok.md), [Antigravity, `agy`](references/agy.md),
[FreeHand](references/freehand.md), [DeepSeek Harness, `dsh`](references/dsh.md).

| In | Out |
|---|---|
| Project memory, rules, skills, commands, output styles, hooks, mods, agents, MCP entries, plugins, settings, permissions, status line | Application code; writing an MCP server |
| Whether a piece or tool is worth having, and why it fails | Open research → `deep-research` |
| What a harness supports today, what is new and what to adopt | The text of a loose prompt → `prompt-design` |

## Definition of Done

- Every answer ends its evidence with one **sources** line: official page opened, installed version, latest
  version whose changes were read and, for text a model follows, which model's guide. Not read → say so.
- A review names each failure with its evidence, and says what already works and stays.
- A change does what was asked, passes the checks and leaves no live mention of what it removed.
- The report separates three things: source edited, installed by the sync, seen working. What was not
  seen working is said, not assumed.

## Quality Bar

- Success means the smallest change that works, taken from today's official page instead of memory.
- A better piece changes what the agent does in a real case. Longer or tidier is not better, and
  copies of the official docs add no value.

## The pattern

1. **Look at what exists.** Search the repo for what already does it or nearly does. Extending or
   removing beats adding. "It does not do that yet" is what extending is for, not a reason to create.
   Create only if no piece of the right type should load for this request; name the closest one.
2. **Choose the type.** [pieces.md](references/pieces.md): §Choose, §Review if it already exists, and the
   block of the type. The user may name the wrong one: say so. For a skill, also
   [skill.md](references/skill.md).
3. **Read today's source**, before writing anything, for every type and harness involved:
   - In the file of that harness: open the official page, check the installed version and run §Latest
     changes. A new native option that does the job wins. If page and CLI disagree, report it.
   - Text a model will follow: [models.md](references/models.md), then open the guide of the model that
     will read it.
4. **Ask only what changes the result:** which harnesses, and global or project.
   For a new skill, rule, style, agent or CLAUDE.md line, or a change in what one makes the model do,
   now follow [prove.md](references/prove.md): cases and today's result before writing, then with and
   without it. No gain → it does not stay.
5. **Make the smallest change**, in the source repo. Read [traps.md](references/traps.md) first. If a
   harness lacks the type ("none"), say so and offer what it does have.
   Impact, before modify / disable / delete / rename: search every mention.
6. **Check.** `bun run check:config` and the tests that touch it. Run them before the change too, so old
   failures are not mistaken for yours. Then the **Prove** line of that type, once, for real.
7. **Clean and install.** Zero live mentions of what was removed. Simulate the sync, look for changes from
   other sessions, then run it ([traps.md](references/traps.md) §Sync).

To judge a tool or review every skill: [evaluate.md](references/evaluate.md).

## Catching up

For "ponme al día" or "qué hay de nuevo", for every source or only the one named:

1. Read §Upstream marks in [lookup.md](references/lookup.md) and the installed versions.
2. Send one cheap reader per source, in parallel, from its mark to today. Each returns one line per
   change with version and link, and how far it read. No such line means it was not read.
3. For each change that touches this setup, open the primary source yourself and find the affected file.
4. Propose, in a short private page: what changes for the user first, then a table with change, link, file
   and action: **Adoptar** (missing here), **Podar** (the host now does it), **Corregir** (a fact here is
   wrong). Count the ignored ones in one line and name the sources that failed.
5. Ask which ones to apply, several at once. Apply only those, with the pattern above.
6. Move the mark of each source the user reviewed, and note what was postponed.

## Eval scenarios

1. "añade a agy un hook que bloquee borrados" → opens the agy hooks page, answers with `decision: deny`,
   not with an exit code.
2. "crea una skill para X" when one already covers X → says which one and proposes extending it.
3. "¿está bien mi CLAUDE.md?" → failures with evidence, each with its new home, and what stays.
4. "hazme un mod que avise de X" → checks first if a hook or an existing mod does it, then validates and tests.
5. "ponme al día" → proposals with primary links; no mark moves before the user answers.
