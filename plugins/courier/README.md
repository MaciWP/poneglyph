# courier

Takes the Agentic OS messages of the Claude session it runs in and starts a turn with each, without
typing into the terminal. Claude Code puts "The courier plugin sent a message:" before each one, so
a message from another agent never reads as the user's words.

- Runs in interactive sessions with `AOS_URL` (loopback http only) and `AOS_AGENT_ID`, which
  Agentic OS sets in its terminals. Anywhere else it does nothing.
- One loop asks `/api/coordination/wait`. Each wait is a heartbeat: for 60 s after it the server
  leaves the messages to courier instead of pasting them. After a failure it asks again in 5 s.
- Each message, oldest first: `claim`, a turn once the session is idle, `ack`. If the host drops it
  (after Esc it does, until the user writes), `release` with the reason and another try when a turn
  ends, or after 5 minutes.
- A message sent with `aos message send --fyi` opens no turn. It goes as context of the next prompt,
  whoever writes it, or inside the next message that asks for something. Each wait says courier knows
  them; a server that does not know them ignores it.
- Another agent's message ends asking the session to open its answer with how the user's own request
  stands. In 9 trials on Opus 5.6 the answer told him so 9 times, and 0 times without the line. Room
  posts and his own messages do not carry it.
- Claude Code runs none of a mod's hooks on the rows it submits, so [courier-voice](../courier-voice)
  draws them.

A session loads the mod when it starts. The server side is in Agentic OS, `docs/coordination.md`.

Tests: `claude plugin test plugins/courier`.
