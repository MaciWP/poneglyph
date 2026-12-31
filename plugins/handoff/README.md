# Handoff

Claude Code mod that writes a handoff document, clears the session and resumes the work in a
clean one. It needs neither Agentic OS nor the Workboard mod, though it uses Workboard's plan
when there is one.

To load it, enable `handoff@poneglyph` in `.claude/settings.machine.json`, run `sync-poneglyph`
and then `claude plugin install handoff@poneglyph`.

## When it hands off

| Reason in the log | When |
|---|---|
| `user-request` | You type `/handoff`, `haz un handoff`, `prepara el traspaso` or `do a handoff` and nothing else. With a path or more instructions, the `handoff` skill answers instead |
| `workboard-plan-end` | The Workboard plan is finished |
| `workboard-plan-switch` | New, unrelated work replaces the plan |
| `pre-compact` | One compaction so far, and the context is 70 % full |
| `compact-limit` | Two compactions |

It looks two seconds after a turn ends, so a queued message starts its turn first. It then waits
for agents, background tasks, scheduled wakeups and your draft. After each handoff, three turns
and two minutes must pass before the next automatic one; a request skips that pause. The limits
are constants in `hooks/core.ts`.

Compactions are counted from the transcript, because on Team and Enterprise accounts the
compaction events never reach an installed mod.

## What it does

1. A fork of the session writes the sections, in at most three minutes. The mod adds the files,
   Git state and plan, removes known secret formats and checks that no required section is empty.
2. The document goes to `~/.cache/poneglyph/handoff/<project>/<time>-<session>.md` with mode
   `0600`, and is read back. The newest 50 per project stay.
3. `/clear` runs. The new session gets the chain's title, the open plan and a message that points
   to the document.

A chain keeps one title: your `/rename`, or the first writer's, until the task changes.

## When something fails

- **Writer or file:** the session stays open and the log says why. The next turn tries once more,
  except for a request you typed. A second failure waits for the pause.
- **`/clear`:** a notice gives the path, and your own `/clear` resumes. If another turn runs first,
  the document is out of date: it stays on disk and nothing resumes from it.
- **You change session, start a turn or write a draft meanwhile:** nothing is cleared.
- **A courier message arrives meanwhile:** it goes back to courier, which sends it again after the
  resumed session's first turn. Messages from other mods always go through.
- **The resume message is refused:** two retries, after 1 and 5 seconds, never sent twice.

Secret removal is by pattern, so it can miss one. The document gives context, never permission.

## Updates

A running terminal keeps the version it loaded. When the plugin registry lists a newer one and
the session is idle, the mod runs `/reload-plugins` once; if that fails, it asks you to do it.

## Log and checks

`~/.cache/poneglyph/handoff/<session>.jsonl` has one row per event. Agentic OS and
`bun .claude/scripts/handoff-report.ts --days 14` read it. `resumed` means the message was
accepted, not that the document was read.

```sh
claude plugin validate plugins/handoff
claude plugin test plugins/handoff
bun test ./plugins/handoff/tests/core.spec.ts
```
