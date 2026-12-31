---
parent: harness-config
name: pieces
description: Which type of piece fits a need, what a good one looks like, how each one fails and how to prove it works.
---

# Pieces: choose, write, prove

Read §Choose, §Review and the block of your type.

## Choose

| The need | Piece |
|---|---|
| A fact or norm every task needs and the code does not show | `CLAUDE.md` / `AGENTS.md` |
| The same, for some files only | Rule with a path filter |
| A procedure or knowledge needed now and then, with judgement | Skill |
| How every answer reads: voice, length, format, role | Output style |
| It must happen, or never happen, without exception | Hook, or a deny permission |
| Work that floods the context, or needs its own tools or model | Agent |
| Draw in Claude Code, add an instant command, rewrite an event | Mod |
| Reach an external system | MCP entry |
| Share any of these across repositories | Plugin |

One fact lives in one place. A visible marker (`ROBIN:`, `Router:`) is defined once, and `CLAUDE.md`
never cites the style. A summary in `CLAUDE.md` of what a skill does makes the model skip the skill.

## Review an existing piece

Find the failure before the fix. Ask for, or look up, a real case where it went wrong, then check in
this order and stop at the first that explains it:

1. **It does not load.** Wrong path, invalid frontmatter, not synced, turned off, cut by a size limit.
2. **Something contradicts it.** The model picks one of the two. Search the same topic in every
   always-loaded file.
3. **It is the wrong type.** A line that is ignored however loudly it is written is a hook, or sits in
   a file that is too long.
4. **It was written for an older model.** See [models.md](models.md).
5. **It is vague.** Two people would check it differently.

On Claude Code, `/doctor prompt-audit <path>` lists stale, dead and contradictory instructions and
changes nothing by itself. No case and no failed check: say it works and leave it.

## CLAUDE.md, AGENTS.md

- **Good:** exact commands to verify work, where the code misleads, decisions the repo does not
  record, corrections made twice. Each line can be checked: "Run `npm test` before committing", not
  "test your changes". Under 200 lines, grouped by headings.
- **Fails when:** it describes what the code shows, repeats a skill, or grows with every incident.
  Imports tidy a file but cost the same context.
- **Test per line:** would the agent get it wrong without it? No → delete it.
- **Prove:** a new session shows it loaded (`/context all` in Claude Code), then one request that
  depends on the changed line. Here, also `bun run budget`.

## Rule

- **Good:** one topic, the narrowest glob that covers it, only what differs from the general norm.
- **Fails when:** it has no filter, so it is `CLAUDE.md` under another name; or the harness has no
  path rules, so it needs another home there.
- **Prove:** open a file that matches and one that does not, and see it load only in the first.

## Skill

Contract, parts and measuring: [skill.md](skill.md).

- **Prove:** [prove.md](prove.md), with one close request that should not start it.

## Output style

- **Good:** describes the answer, not the work. Says what to write rather than what to avoid, with a
  short example of a good answer. States when to break its own rule (errors, risks, a request for detail).
- **Fails when:** it holds project facts or work steps; its limits are so hard that the prose turns
  choppy; or its own formatting contradicts the format it asks for.
- **Prove:** [prove.md](prove.md), with a one-line question, a failed task and a long report. A style
  does not reach subagents.

## Hook

- **Good:** decides without judgement, fast, and its message tells the agent what to do instead.
- **Fails when:** it enforces a preference that has exceptions, or breaks silently and lets everything
  through.
- **Prove:** feed it one payload that must be blocked, one that must pass and one malformed. Then see
  it fire in a session.

## Agent

- **Good:** one job, a description that says when to delegate to it, only the tools it needs, a named
  model, and the exact shape of the report it returns. It starts without the conversation, so its
  file or its prompt carries the context.
- **Fails when:** a few reads would do, or a standing order pushes the model to delegate everything.
- **Prove:** launch it once and check one fact of its report at the source.

## Mod

Claude Code only: JavaScript or TypeScript handlers inside a plugin. Another harness needs a hook, a
skill or nothing. First ask whether a settings hook, a skill or an existing mod already does it.

- **Start:** the built-in `plugin-authoring` skill knows the API of the installed version. It does not
  replace the official mods page and §Latest changes: open both. It writes in a temporary session
  folder, so work on the real one with `claude --plugin-dir ./plugins/<name>`.
- **Good:** hooks the fewest events, calls `next(e)` unless it means to answer, and falls back to text
  where nothing draws (`claude -p`, some apps). Read the README of the nearest mod in `plugins/` first.
- **Fails when:** a guard without `.catch` throws, because the action then goes ahead; `$` is stored in
  a variable or an event name is not a literal, so the static check rejects it; it imports from outside
  its folder; it keeps data in memory and a reload clears it;
  or it starts a process on every tick when an event or a slower read would do.
- **Risk:** it runs unsandboxed with the user's permissions. Say what it reads, runs and sends.
- **Prove:** `claude plugin validate <dir>` and read its `hooks:` and `calls:` lines, since a missing
  event never fires; `claude plugin test <dir>`; the repo's `bun test ./plugins/<name>/tests/*.spec.ts`;
  then see it in a session. `/plugin` lists the active mods.

## Settings, permissions, MCP entry, plugin

- **Good:** the narrowest scope that works, one key per need, the value checked on today's page.
- **Fails when:** a key was renamed or belongs to another file, so it is ignored without an error.
- **Prove:** the harness shows it as loaded (`/status`, `/permissions`, `/mcp`, `grok inspect`), then
  one action that depends on it.
