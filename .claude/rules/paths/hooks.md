---
paths:
  - ".claude/hooks/**"
---

## Hooks

What the code does not say. Each hook's header holds its behaviour, cause and log format; read it before you
change one. What runs, and in what order: `.claude/settings.global.json`. Other hosts: `native-hook.ts` and
`docs/harness-adapters.md`.

### Writing one

- TypeScript run with `bun`. A shell hook needs `#!/bin/bash`: `#!/usr/bin/env bash` fails on Windows.
- PreToolUse and PostToolUse may not fire (#6305, open): never the only guard. `prompt-router.ts` and the
  notes are best-effort too. UserPromptSubmit, Stop, SessionStart and InstructionsLoaded fire reliably
  (#17277, about UserPromptSubmit, was closed in January 2026).
- Exit code 2 blocks. Any other non-zero code, a timeout or a failed import lets the call through, unless
  the entry has `onFailure: "block"`.
- Output that starts with `{` and ends with `}` must be valid JSON, or the host reports an error.
- Stop and SubagentStop take two channels: `systemMessage` for the user, `additionalContext` for the model.
  The second keeps the turn going without counting as an error; `security-gate.ts` uses both.
- PermissionRequest: a hook that allows by default silently overrides the `ask` list. None is registered.
- One hook owns a tool's input: two that return `updatedInput` overwrite each other. Agent input belongs to
  `router/agent-hooks.ts`.
- Prefer a reminder to a Stop block, which costs a whole model turn.
- The payload `cwd` follows the agent's `cd`; the project is `CLAUDE_PROJECT_DIR`.
- `learnedLog()` writes to `<project>/.claude/learned/` only when that project git-ignores it, otherwise to
  `~/.claude/learned/<project>/`. `appendLog` drops the older half past 1 MB.
- `~/.claude/hooks` links here, so a saved edit is live in every open session, while installed settings
  change only with a sync. To retire a hook: remove its entry, leave a silent file, sync, then delete it.

### Other hosts

- Codex hooks need native trust. Registered is not executed: look for the run in its log.
- Grok reads context only from PreToolUse `additionalContext`. agy takes it through `injectSteps`, and a
  non-zero exit does not block there.
- Codex and agy tests of `native-hook.ts` start the real router (a paid `claude -p`) once `CLAUDECODE` is unset:
  set `PONEGLYPH_ROUTER=off`, or a stand-in in `PONEGLYPH_CLAUDE_BIN`.
- Share the decision, translate the payload and the answer, and test real stdin and stdout. Never parse
  another host's transcript as Claude JSONL: `scripts/lib/host-turns.ts` reads theirs.

### By event

| Event | Hook |
|---|---|
| PreToolUse | (1) `headless-model-gate.ts`: no headless run without a model, or on an expensive one. (2) `remote-git-gate.ts`: push and PRs only when the user asked this turn; never a skipped git hook. (3) `router/agent-hooks.ts`: router task, one line for Haiku and Sonnet agents, spawn cap. (4) `scratch-rm-hint.ts`: an `rm -r` that `scratch-rm.ts` would do goes back to the agent instead of asking |
| PostToolUse | `turn-nudges.ts`: note in English |
| UserPromptSubmit | `prompt-router.ts`, async: on Claude it stands in for the `log-pose` mod |
| Stop | `security-gate.ts`: secrets in the files of the turn, once per line and session |
| SubagentStop | `router/agent-hooks.ts`: parses the router's answer |
| SessionStart, `compact` | `instructions-loaded.ts`: language reminder |
| InstructionsLoaded | `instructions-loaded.ts`: logs what loaded |

### What the git gate does not see

A guard against the honest shortcut, not a boundary: that is GitHub (token scope, required review). The
gaps in remote actions are listed at the top of `lib/remote-git.ts`.

- **Skipped git hooks it misses:** an edit that writes `hooksPath` into `.git/config`; emptying or deleting
  `.pre-commit-config.yaml` or a `.husky/` file; a hook file emptied through a redirection; `-n` on a command
  other than `commit`; a prefix shorter than `--no-veri`; an off switch exported in an earlier call.
- **Read too strictly:** an `unset` after the export is not read, so that command stays denied.
- **Read as an order when it may not be one:** an order inside a reported or conditional sentence («te dije haz
  push», «si fallan los tests, haz push»), and an assent whose next word names the action for another reason
  («Sí, merge es peligroso»).

### Tried and retired: do not register again

- A git-discipline warning at Stop: 2 of 21 were real, and the gate already covers remote actions.
- `learning-inbox.ts`: 4 entries in 6 weeks, half of them noise.
- An open-plans reminder at SessionStart: followed 1 time in 9. A plugin can still add one.
- Keyword skill hints, `/clear`, `/autocompact`, `/model` and `/effort` hints by prompt shape: they hardly
  ever led to anything. Skills and effort belong to the router and `log-pose`.
- `loop-guard.ts`: 1 real warning in 45 days. The whole-file dump refusal (`bash-output-shaper.ts`): in 322 of
  368 blocks the model went back to the same file. The design-file note: 9 of 197 led to a read.
- `haiku-context-brake.ts` watched only `Read`; the requests over 100k came from parallel Bash and web calls.
  The 120k auto-compact window is what keeps Haiku under the price step.
- The factory grant (unattended push and draft PR): never used. The user wants both only on request.
- A next-prompt reminder about questions asked as plain text: 6 in 18,970 runs.
- A PreModelSwitch guard and a Stop gate that runs tests: declined as over-engineering. The session runs the tests.
