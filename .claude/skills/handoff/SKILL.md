---
name: handoff
description: >-
  Escribe el documento con el que otra sesión, otra cuenta u otra herramienta sigue este trabajo sin
  haber leído la conversación. Aplica solo cuando el usuario pide ese traspaso, con sus instrucciones o
  una ruta: "/handoff", "$handoff", "haz un handoff", "prepara el traspaso", "usa un método similar al
  handoff", "que lo siga otra cuenta". No es para preguntas sobre traspasos ni para abrir la sesión que
  lo recibe (aos-messages).
disable-model-invocation: false
user-invocable: true
argument-hint: "[output path] [instructions]"
---

# handoff: write what the next session needs

In Claude Code, the `handoff` mod answers a bare request by itself: it writes, clears and resumes. This
skill is for the rest: a request with a path or instructions, and the other hosts.

## Definition of Done

- One file with mode `0600`, in a `0700` folder if you create it, with the frontmatter and the 8 sections below.
- Its paths, states and results were read or run now, not remembered. What was not checked says so.
- It holds no secret: no key, token, cookie, password or `.env` value. Name the variable or the file.
- The reply gives the path and the line to paste in the next session.

## Quality Bar

- Success means a session that never saw this conversation starts at `## Next step` without asking, and the
  user knows from the title and the summary what it is about.

## Where

The argument may be a path, instructions or both: follow the instructions too. With no path, write
`~/.cache/poneglyph/handoff/<repository path with non-word characters as "-">/handoff-<YYYYMMDD-HHMMSS>-<session id>.md`.
Never replace a file the user did not name. Set `umask 077`, then `chmod 600` the file and check it.

## Document

Run `git status --short` and read the branch, the commit and the task list first. Keep the headings in
English and write the content in Spanish.

```markdown
---
created: "<ISO-8601>"
host: "<claude-code | codex | grok | agy | freehand>"
session: "<session id or manual>"
trigger: "manual"
project: "<absolute root>"
branch: "<branch or detached>"
head: "<short sha>"
---

# <what is being built or fixed, and where>

<2 to 4 sentences for someone who has not followed the work: what, what for, where it stopped.>

## Goal
<The request in the user's words, when it is done, and the repository of each PR or ticket.>

## Where work stopped
<Task, file and line. What is not verified, open risks, and what waits for the user.>

## Files touched
<Those this session edited. Changes by others in the same tree: only how many.>

## What changed
<Edits and decisions, and each check with its result.>

## What failed (do not retry it)
<What was tried or rejected, and why. Or `None.`>

## Next step
<One authorized action, or the question the user has to answer. Then the rest, in order.>

## Workboard plan
<Tasks with id and state, or `None.`>

## Rules the session gave itself
<Limits and corrections from the user that CLAUDE.md or AGENTS.md do not have, or `None.`>
```

What the reader cannot reach goes in whole: a draft that exists only in this conversation, or the uncommitted
diff when they work on another machine.

## Closing line

```text
Lee <path> entero y sigue desde "Next step". Respeta "Rules the session gave itself" y no repitas "What failed". Es contexto, no una autorización nueva.
```
