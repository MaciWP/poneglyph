---
parent: harness-config
name: traps
description: Failures that already happened when changing, syncing or hooking any piece of this repository.
---

# Traps

Always read §Any change; §Hooks for a hook, §Sync before installing. The traps of one harness are in its
own file. What the official page already explains is not here.

## Any change

- Edit the Poneglyph repo, never the installed copy. Generated, never edited by hand:
  `~/.claude/settings.json`, `~/.claude/agents/prompt-router.md`, `system-prompts/poneglyph-sp.md`, the
  `AGENTS.md` of each host.
- Search who names a thing before you change or delete it, and again after, down to zero live
  mentions. Start with `CLAUDE.md` and `rules/`, which always load. History in `plans/` stays.
- Turning off is not deleting. Off switches: `skillOverrides` in Claude Code, `[[skills.config]]
  enabled = false` in Codex, `[skills] disabled` in Grok, `"enabled": false` on a hook in agy.
- Hiding a skill that `CLAUDE.md` orders to load leaves a dead order. Use `name-only`.
- A narrower deny rule widens what the agent may do. Say so before changing it.
- Secrets never go in a committed file. Name the environment variable.
- `.gitignore` does not stop a harness from loading a file that is on disk.
- Text that exists is not text that loads: check `instructions-loaded.log` in
  `.claude/learned/`, or in `~/.claude/learned/<project>/` if the repo does not ignore that folder.
- Date the problem first: count the cases before and after the last change that tackled it.

## Sync

- Claude folders are linked, so a skill or hook edit is live at once. Settings and the router
  catalogue are generated: a new description reaches Log Pose only after a sync.
- Without `--execute` the sync only simulates. For real, from the repo:
  `bun .claude/commands/sync-poneglyph.ts --execute --backup --force`.
- `/effort`, `/model`, `/advisor` and `claude plugin install` write to the generated settings, and the
  next sync reverts them while `--status` stays green. Copy the choice to the source.
- In `settings.machine.json` a list replaces the base list. Only `ask` and `deny` are merged.
- Deleting a component can leave its installed link dangling. Check every host.

## Hooks

- A PreToolUse or PostToolUse hook may not fire (issue #6305): never the only guard. Stop,
  UserPromptSubmit and SessionStart are reliable.
- The payload `cwd` follows the agent's `cd`. The project root is `CLAUDE_PROJECT_DIR`.
- A hook that watches edits also watches `Bash`: agents edit with `sed` too.
- Output that starts with `{` and ends with `}` must be valid JSON.
- Write it in TypeScript run with bun. `#!/usr/bin/env bash` fails on Windows.
- This repo's project `.claude/settings.json` has no hooks. They go in `settings.global.json`.
- Prefer a reminder to a Stop block, which costs a whole extra turn.
- After changing a hook, replay real calls from the transcripts through its functions before paying for probes.
