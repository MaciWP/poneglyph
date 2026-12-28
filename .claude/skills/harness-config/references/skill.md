---
parent: harness-config
name: skill
description: How a Poneglyph skill is built, the contract for its description, and how to measure a description change.
---

# Writing a skill

A skill is a folder with a `SKILL.md`: knowledge the model loads only when a task needs it. Write
one when a procedure needs judgement, comes up now and then, and holds something the model does not
already know. A bad skill makes results worse, so the default is short. If in doubt about the type,
[pieces.md](pieces.md) §Choose.

## Parts

| Part | Rule |
|---|---|
| Folder and `name` | The same kebab-case word, 64 characters at most |
| `description` | The only part read before loading. Contract below |
| Body | Under 500 lines, and far fewer if possible. What the model would get wrong without it |
| `## Definition of Done`, `## Quality Bar` | Required by `check:config`, in prose, before the procedure |
| `references/` | Detail for one case, one level deep, named in the body with when to read it |
| `scripts/` | Steps that must come out the same every time |
| Evals | Three real requests or more, written before the body |

Start from `templates/skill/` (`reference`, `research` or `workflow`) and drop the sections that say
nothing. Format every harness shares: https://agentskills.io/specification. Codex `$skill-creator` and Grok `/create-skill` only draft: their output goes through the
same checks. No `effort` in the frontmatter (the user's choice). For another repo, keep to the shared
format and that repo's language.

## Definition of Done and Quality Bar

- A fixed procedure states its output, the evidence and when it returns.
- A variable task reuses the criteria agreed with the user, or proposes them and waits.
- The Quality Bar names results that can be observed. More text, sources or steps are not quality.
- The skill ending does not end the task: the caller still owns it.
- Never lower the criteria afterwards to fit what came out.

## Description contract

Its reader is Log Pose and the prompt router, which choose from this text alone.

1. Spanish, third person ("Revisa…", "Aplica…").
2. The first sentence names the action and the whole scope: sometimes nothing else is read.
3. What the user wants to achieve, not the steps inside.
4. Situations where it applies even if the user does not name the topic.
5. 3 to 5 requests in quotes, the way the user says them, English terms included.
6. `No es para`, naming the skill that does that job instead. Never name one that loads alongside:
   it stops both from being chosen together.
7. 300 to 600 characters: past 600, whole sentences are cut. No `when_to_use`, since Codex ignores it.
8. No `disable-model-invocation: true`, unless the user wants a skill that only they can start. Log
   Pose and the router drop those skills, so nothing ever proposes them.

## Measuring a description

- Write the test requests before the new text, and never copy their words into it.
- Run old and new at least twice each: one run varies by about 6 in 64.
- Log Pose: `bun .claude/evals/log-pose-v3.ts --arm s-v2 --run 1 --cases <file.jsonl>`, one
  `{"id","text","previous"}` per line. It reads the synced catalogue, so sync first.
- Router over the real history: `bun .claude/evals/router-heldout.ts --score --catalog <file>`.
- Two rewrites without gain: change the structure, not the words. Keep the best measured text.
