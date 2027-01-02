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
   It also copies, word for word from the transcript, what you said and the agent's last answer.
2. The document goes to `~/.cache/poneglyph/handoff/<project>/<time>-<session>.md` with mode
   `0600`, and is read back. The newest 50 per project stay.
3. The session is renamed `<title> (traspasada)` and `/clear` runs. The new session gets the
   chain's title, the open plan and a message with where the work stopped and what is next. Over
   1,200 characters each loses its middle and keeps its last 800, where the questions are; the message says so.
4. Before it uses any tool, the new session shows how things were left: the state, a short table of
   results, what waits for you and what it does now. Then it reads the document, checks the
   repository, does the authorized work that does not depend on you and asks at the end.

A chain keeps one title: your `/rename`, or the first writer's, until the task changes.

The session forgets most of your messages when it compacts; the transcript does not. So the mod
copies them without a model: what you typed, also during a turn, your answers to questions, the
comment you leave when rejecting a tool or a plan, and the text you give to a skill. Pastes,
settings commands and messages from other agents stay out. Limits: 250 words per message and
1,200 in all, the first message and then the latest. The document gives the transcript's path for
the rest.

The last answer is the main agent's, never a helper's. Over 800 words it loses its middle. If the
turn stopped on a question or a plan and you said nothing after it, the document says what was asked. With no
answer, or a transcript that cannot be read, it says that instead.

The rules of a document reach the writer of the next one, so they survive a chain of handoffs.

A session that was handed off says so when it is opened again, with the title and id of the last
one in its chain. It is only a notice: you can go on there. A copy made with `/branch` has another
id and gets none.

## When something fails

- **Writer or file:** the session stays open and the log says why. The next turn tries once more,
  except for a request you typed. A second failure waits for the pause.
- **Your messages, the last answer or the inherited rules cannot be read:** the handoff goes on without them, and
  the log has a `user-words-missing` or `rules-missing` row.
- **`/clear`:** the session takes its name back, a notice gives the path, and your own `/clear`
  resumes. If another turn runs first, the document is out of date: it stays on disk and nothing
  resumes from it.
- **You change session, start a turn or write a draft meanwhile:** nothing is cleared, and the
  session keeps its name. One you left at that moment takes it back when you open it again.
- **A courier message arrives meanwhile:** it goes back to courier, which sends it again after the
  resumed session's first turn. Messages from other mods always go through.
- **The resume message is refused:** two retries, after 1 and 5 seconds, never sent twice.

Secret removal is by pattern, so it can miss one, and your copied messages may hold one you typed.
The document gives context, never permission: an old "commit it" among your messages authorizes
nothing in the new session.

## Updates

A running terminal keeps the version it loaded. When the plugin registry lists a newer one and
the session is idle, the mod runs `/reload-plugins` once; if that fails, it asks you to do it.

A reload keeps what the mod had counted in the session: compactions, edited files, failed commands
and what it was waiting for. A restart starts from zero. If that memory cannot be passed on, the log
has a `memory-missing` row.

## Log and checks

`~/.cache/poneglyph/handoff/<session>.jsonl` has one row per event. Agentic OS and
`bun .claude/scripts/handoff-report.ts --days 14` read it. `resumed` means the message was
accepted, not that the document was read.

```sh
claude plugin validate plugins/handoff
claude plugin test plugins/handoff
bun test ./plugins/handoff/tests/core.spec.ts
```
