---
name: handoff
description: >-
  Escribe un documento de traspaso (handoff) estructurado de 8 secciones con modo 0600 y sin
  secretos para continuar el trabajo en una sesión limpia tras /clear. Úsala para "/handoff",
  "$handoff", "haz un handoff", "prepara el traspaso de sesión".
disable-model-invocation: true
user-invocable: true
argument-hint: "[output path]"
---

# handoff: write a structured session handoff document

Produce one verified Markdown handoff document so a fresh session can resume this task with
zero lost context after clearing the conversation.

## Definition of Done

- One Markdown file exists at the resolved output path with POSIX permissions `0600` (inside a
  `0700` directory) and contains YAML frontmatter plus all 8 required `## ` sections.
- `## Goal`, `## Where work stopped`, and `## Next step` are concrete and non-empty; `## Files
  touched` and `## Workboard plan` reflect verified local state rather than memory.
- No tokens, API keys, cookies, passwords, bearer headers, private keys, or `.env` values appear
  anywhere in the document.
- The reply prints the written file path and one exact pasteable resume prompt for the next
  session.

## Quality Bar

- Success means a cold session with no prior history can execute `## Next step` immediately
  without re-investigating solved questions or repeating failed attempts.
- Generic summaries, invented file paths, omitted failures, or pasted secrets fail the bar.

## Output path

1. If `$ARGUMENTS` names a path (e.g., `handoff.md` or `docs/handoff.md`), write there.
2. Otherwise default to `~/.cache/poneglyph/handoff/<project-slug>/handoff.md`, where
   `<project-slug>` is the repository root path with non-word characters replaced by `-`
   (last 80 characters). This keeps `git status` clean in shared repositories.

Write the file with restrictive permissions (`umask 077`, `chmod 600` on POSIX) so local session
notes are never world-readable.

## Required schema (exact frontmatter and 8 sections)

Gather live facts first (`git rev-parse --abbrev-ref HEAD`, `git rev-parse --short HEAD`,
`git status --short`, and any active workboard/task plan), then write this exact structure:

```markdown
---
created: "<ISO-8601 timestamp>"
host: "<claude-code | codex | grok | agy | freehand>"
session: "<session id or manual>"
trigger: "manual"
project: "<absolute project root>"
branch: "<git branch or detached>"
head: "<short sha>"
---

# Session Handoff

## Goal
<Original user ask and active acceptance criteria / DoD.>

## Where work stopped
<Exact task, step, file/line, and in-progress state.>

## Files touched
<Files edited in this session plus `git status --short` output, or `None.`.>

## What changed
<Completed edits, commits, and checks already run with their results.>

## What failed (do not retry it)
<Failed commands, dead-ends, and rejected approaches with why they failed, or `None.`.>

## Next step
<Single concrete first action to execute immediately after resuming.>

## Workboard plan
<Current task list (ID, parent, state, title), recent checks, and a JSON restore block if applicable; `None.` if no plan is active.>

## Rules the session gave itself
<Session-local decisions, constraints, user corrections, and preferences not already in CLAUDE.md/AGENTS.md, or `None.`.>
```

## Security

- Never copy API keys, tokens, cookies, passwords, bearer headers, private keys, or `.env`
  values into the handoff document. Reference environment variable names or file paths only.
- Verify the written file exists and has mode `0600` before replying.

## Closing message

After verifying the file on disk, show the path and the exact prompt for the user to paste after
clearing the session:

```text
Read <output-path> in full, follow every rule in "Rules the session gave itself", do not repeat anything in "What failed (do not retry it)", and continue immediately from "Next step".
```
