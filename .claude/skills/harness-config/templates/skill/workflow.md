---
name: {{SKILL_NAME}}
description: |
  {{DESCRIPTION}}
  Use for "{{TRIGGER_PHRASE_1}}", "{{TRIGGER_PHRASE_2}}". Not for {{NOT_FOR}}.
disable-model-invocation: false
argument-hint: "[{{ARG1}}] [{{ARG2}}]"
---

# {{SKILL_TITLE}}

{{Purpose of this workflow}}

Instantiate: `{{SKILL_NAME}}` kebab 1–64 matching the directory; `description` 1–1024; `argument-hint` is a string. Set `disable-model-invocation: true` only when the user alone may start it: Log Pose and the router then never propose it. Codex: also set `agents/openai.yaml` `allow_implicit_invocation: false` if implicit match must not fire. This repo: follow the description contract in `harness-config/references/skill.md` (Spanish, `Úsala para` / `No es para`, no `when_to_use`).

## Definition of Done

- Reuse the agreed task criteria. For variable scope, propose the concrete result and required checks, then wait before Step 1.
- {{Observable result of this workflow or selected mode}}
- {{Required verification and handoff that close this invocation}}
- On success, return to the caller and stop this workflow. Failed required checks need repair or a reported blocker, not a success claim.

## Quality Bar

- For variable scope, reuse agreed quality priorities or resolve them with the DoD before Step 1.
- Success means {{desired result}} and {{observable behavior that produces it reliably}}.
- Complete the required workflow within scope. Extra steps, repeated passing checks and unrelated improvements add no value.

## When NOT to use

- {{This is a one-off edit, not a repeatable procedure}}
- {{The always-do belongs in a hook or project memory}}

## Usage

```text
/{{SKILL_NAME}} {{arguments}}
```

## Prerequisites

- [ ] {{Prerequisite 1}}
- [ ] {{Prerequisite 2}}

## Steps

### Step 1: {{Action title}}

{{Instructions}}

### Step 2: {{Action title}}

{{Instructions}}

### Step 3: Verify

{{Verification}}

## Eval scenarios (≥3)

1. {{Happy path with arguments}}
2. {{Missing prerequisite: must stop}}
3. {{Partial failure: rollback or report, do not claim done}}

## Anti-patterns

| Avoid | Instead |
|---|---|
| {{Claim done without the verify step}} | {{Run the check named in Step 3}} |

## Error handling

| Error | Cause | What to do |
|---|---|---|
| {{Error 1}} | {{Cause}} | {{Solution}} |
| {{Error 2}} | {{Cause}} | {{Solution}} |

## Content map

| Topic | File | Read when |
|---|---|---|
| {{Topic}} | `references/{{file}}.md` | {{When to load}} |
