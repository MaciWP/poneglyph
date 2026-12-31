# Hud

Claude Code mod that draws a stats bar above the prompt: model and effort, prompt cache, cost, the
work in hand, context and plan limits. It replaces a `statusLine` command and leaves the footer
under the prompt to Claude Code.

```
╭─ SESIÓN ────────────────────────────────────────────────────┬─ TRABAJO ──────────────────────────────────────────────────────────────────┬─ CONTEXTO ──────────────┬─ LÍMITES ────────────────────────────────────────────────╮
│  ◆ Opus 5.5 · alto    caché caduca en 54 min   gasto $12,46 │ plan ▰▰▰▱▱▱▱▱ 4 de 12   CI 7/7   cobertura 82 %   tests ✓   2 agentes      │ ██▋        26 % de 200k │ 5 h █▉     31 % · renueva en 2 h 10   semana ▊      13 % │
╰─────────────────────────────────────────────────────────────┴────────────────────────────────────────────────────────────────────────────┴─────────────────────────┴──────────────────────────────────────────────────────────╯
```

- **Frame.** On a terminal, three rows as wide as the band; a section with nothing to say is left
  out. As it narrows, words go before figures, in the order of `DETAIL` and `RAISE` in
  `hooks/core.ts`. Where no frame fits it is one row:
  ` Opus 5.5  ctx 26% · 4/12 ●●● · 5h 31% · caché 54 min`.
- **Desktop app.** The same figures in the same order inside a thin border, each in a box of its own
  that wraps whole to the next line; the gauges are drawn as boxes. The engine refuses the whole
  tree over one bad prop (a width of `26.4%`), which the tests do not see: ask a real session for it.
- **Context.** A share of the window Claude Code compacts at. The grey start of the gauge is what
  every turn carries before the conversation, named by letter when there is room: `S` system
  prompt, `H` tools and MCP, `M` memory files, `K` skills, agents and commands, `O` other.
  There is no figure from a `/clear` or a compaction to the next answer.
- **Cache.** Counts down to the expiry the engine reports, read after each request.
- **Limits.** A window that has reset leaves the bar. `se llena a las 16:40` appears when, at the
  pace of the last hour, the 5-hour window fills before it resets.
- **Work.** The plan, CI, coverage, local tests and `GitHub ✗` come from the workboard mod
  (`$.workboard.summary`); without it only the running agents show. CI that is pending or ran on
  another head is not drawn; an amber coverage is out of date.
- **Local model.** Behind Agentic OS's relay (`ANTHROPIC_BASE_URL` on loopback ending in `/ai`) the
  last answer's speed takes the place of the cost.
- **Pasted images.** Inside an Agentic OS terminal (`AOS_URL` on loopback and `AOS_AGENT_ID`) each
  `[Image #N]` of the draft goes there as bytes, and one line says whether it arrived. Elsewhere
  the draft is not read.

## What depends on it

- Agentic OS reads the bar's words from the screen (`web/features/terminals/hud.ts`): changing a
  title, `ctx`, `caché`, `lleno` or `se llena a las` breaks it.
- `~/.cache/poneglyph/usage.json` (`sessionUsage`, `sessionResetAt`, `weeklyUsage`,
  `weeklyResetAt`), written on every reading of the plan limits. This mod is its only writer.

It adds no token and no model request. Each second it asks the engine for its agents and workboard
for its summary; in an Agentic OS terminal it also reads the draft every 200 ms.

## Verification

```sh
claude plugin validate plugins/hud
claude plugin test plugins/hud
bun test ./plugins/hud/tests/*.spec.ts
```

The tests stub the host: how a real terminal paints is checked on screen. For the desktop, pipe a
`ui_attach` (`surface: "desktop"`), a message and a `ui_render` of `AbovePrompt` to
`claude -p --input-format stream-json --output-format stream-json --verbose --plugin-dir plugins/hud`:
the answer must say `"drawn_by":["hud"]`.
