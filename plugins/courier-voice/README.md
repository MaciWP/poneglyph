# courier-voice

Draws the Agentic OS messages that [courier](../courier) delivers as a violet box in the chat.

It is a mod of its own because Claude Code runs none of a plugin's hooks on the rows that plugin
submitted (checked live on 2.1.358), so courier cannot draw them. It draws only rows the engine
stamped `{kind: "plugin", name: "courier"}`, whatever their text says.

- Folded: `Agentic OS · <sender>`, and below it the message's first line, in 3 rows at most. The
  sender is `tú`, the title of the agent's session, or the room and the role for a post of a
  crew's room.
- Expanded (ctrl+o): the whole message as markdown, without the header or the reply line.
- The dim «Prompt from the courier plugin» label above the box is the engine's.

The text format is `deliveryText` in Agentic OS (`server/features/coordination/messages.ts`);
the lines above a room post are `roomPrefix` (`server/features/crews/service.ts`).

Titles come from `GET /api/coordination/log?day=<today>` (Agentic OS, loopback `AOS_URL` only), read in the
background when a row names an agent not looked up yet. Until one lands, or when there is none, the
box shows the first 8 characters of the id. That read covers today and the open sessions, so an
old message of a resumed chat can keep its id. A failed read waits 30 s.

## Install

Poneglyph lists it in `.claude-plugin/marketplace.json` and enables it with
`"courier-voice@poneglyph": true` under `enabledPlugins` in `.claude/settings.machine.json`; after
the sync, `claude plugin install courier-voice@poneglyph`. A session loads it at start.

## Tests

From the repo root:

    bun test ./plugins/courier-voice/tests/core.spec.ts
    claude plugin test plugins/courier-voice
