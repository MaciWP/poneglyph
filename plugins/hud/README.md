# Hud

Native Claude Code mod that draws above the prompt, in the band under the transcript:

- **A stats bar**: the model and effort, context, the work in hand, the 5-hour and weekly plan limits, the cache countdown and the session cost, each named by a label. Behind Agentic OS's relay (`ANTHROPIC_BASE_URL` on loopback ending in `/ai`), whose local model is never charged, the cost gives way to the last answer's speed (`responde a 225 tok/s`) for the whole session, whatever `/model` picks later. It replaces a `statusLine` command such as ccstatusline, and leaves the footer under the prompt to Claude Code.
- **Thumbnails of pasted images**. Each `[Image #N]` in the draft gets a preview of up to 48×12 cells in a rounded frame, captioned with its number and size in pixels (`#1 · 547×267`). The previews leave once the prompt is sent.
  Inside an Agentic OS terminal (`AOS_URL` on loopback and `AOS_AGENT_ID` set), the images go to
  Agentic OS as bytes (`POST /api/terminals/<id>/drafts`), which shows them at full resolution
  over that terminal; the band keeps one line (`▣ #1 #2 · a resolución completa en Agentic OS`).
  If Agentic OS refuses or cannot be reached, the block thumbnails come back.

The context is measured against the window Claude Code compacts at (`rawMaxTokens` of the summary
breakdown, read at start, on a model switch and after each answer), so a 1M model with
`autoCompactWindow` 300000 reads `de 300k`. When the cache is about to go cold over a half-full
window, or the window passes 66 % (~200k of 300k, before the engine compacts near 270k), the band
proposes **Compactar ahora** (`c`) or **Descartar** (`x`). It never compacts on its own.

On a terminal the bar is a frame of three rows across the band. Each group of figures is a
section under its title in the top edge, between rules that cross the frame: the session (model,
effort, cache, cost), the work in hand, the context and the plan limits.

```
╭─ SESIÓN ────────────────────────────────────────────────────┬─ TRABAJO ──────────────────────────────────────────────────────────────────┬─ CONTEXTO ──────────────┬─ LÍMITES ────────────────────────────────────────────────╮
│  ◆ Opus 5.5 · alto    caché caduca en 54 min   gasto $12,46 │ plan ▰▰▰▱▱▱▱▱ 4 de 12   CI 7/7   cobertura 82 %   tests ✓   2 agentes      │ ██▋        26 % de 200k │ 5 h █▉     31 % · renueva en 2 h 10   semana ▊      13 % │
╰─────────────────────────────────────────────────────────────┴────────────────────────────────────────────────────────────────────────────┴─────────────────────────┴──────────────────────────────────────────────────────────╯
╭─ SESIÓN ─────────────────────────┬─ TRABAJO ───────────────────────────────────┬─ CONTEXTO ──┬─ LÍMITES ─────────────╮
│  Opus 5.5   caché 54 min  $12,46 │ plan ▰▰▰▱▱▱▱▱ 4 de 12  tests ✓              │ █▌     26 % │ 5 h 31 %  semana 13 % │
╰──────────────────────────────────┴─────────────────────────────────────────────┴─────────────┴───────────────────────╯
```

The frame and its rules are in the theme's accent, the titles in the labels' grey. It is as wide
as `bodyColumns`, which already leaves out the engine's five cells at the right end. The room
left over goes first to words and gauges, a step at a time and each only if it fits: the week
and the reset time of the limits, then all the context can say, then the gauges and words of the
limits, the session and the work. The blanks that still remain go to the work, or to the context
without it, so the limits end at the right edge.
Without a plan, a quality signal or an agent the work section is not drawn.

The context gauge draws first, in grey, the share of the window every turn carries before the
conversation starts, and then the conversation in the gauge's colour. With room the section
names that fixed share by letter, as `26 % de 200k · S 5k H 23k M 6k K 1k`:

| Letter | What it counts, as `/context` lists it |
|---|---|
| `S` | System prompt |
| `H` | System tools, MCP tools, MCP server instructions |
| `M` | Memory files |
| `K` | Skills, custom agents, slash commands |
| `O` | Any other used row but Messages |

With `ANTHROPIC_BASE_URL` on Agentic OS's relay to its local engine (`http://<loopback>/api/ai` or
`/api/machines/<id>/ai`), the bar asks that relay one second after each answer and shows how many
tokens per second the engine wrote; an answer it cannot measure leaves no figure. Any other base
URL is never asked.

A part under 500 tokens is not named. The figures are the engine's local estimate, read with the
window at start, on a model switch and after each answer; without them the gauge has one colour.

As the band narrows the frame says less, in this order: the session's words (`caduca en`,
`gasto`) and effort, the words and gauges of the limits (`renueva en`), the letters of the
context's fixed share, its `de 200k` and half its gauge, the reset time, the rest of the context
gauge, the session's cache and cost, the
week, and only then the words of the work, which shrink as described under *The work in hand*
(cache, cost and the week come back beside the short work when it leaves them room). The fill
time stays at every width, as `se llena a las 16:40` or, short of room, `→ 16:40`. With
every figure and signal present the long form needs 243 cells and the frame fits down to 48 (56
with the fill time); it fits down to 37 without work. At 120 cells the work keeps its words unless every signal fails at
once; then the failures keep theirs and the rest are marks. Below that, with neither context nor work to show, and off the terminal
(the desktop Code tab has no cell grid for the rules) the bar is one row, which keeps the widest
of four levels that fits. The frame counts one cell per character, so a terminal set to draw
ambiguous-width glyphs (`─`, `│`, `▰`) two cells wide breaks its right edge. The one row's levels:

```
 ◆ Opus 5.5 · alto   CONTEXTO ██▋        26 %  5 HORAS █▉     31 % ↻ 2 h 10  SEMANA ▊      13 %  CACHÉ 54 min  GASTO $12,46
 ◆ Opus 5.5 · alto   CONTEXTO █▌     26 %  5 HORAS 31 %  SEMANA 13 %  CACHÉ 54 min  GASTO $12,46
 ◆ Opus 5.5 · alto   CONTEXTO 26 %  5 HORAS 31 %  SEMANA 13 %  CACHÉ 54 min  GASTO $12,46
 Opus 5.5  ctx 26% · 5h 31% · caché 54 min
```

Full needs 123 cells with every figure, mid (only the context gauge) 96, compact about 90, and
minimal drops week and cost. The model sits in a pill with the theme's accent and labels are
grey. Each figure has its own hue, all theme keys, so they follow a light or dark theme:

| Figure | Color |
|---|---|
| Context | traffic light: `success` under 50 %, `warning` under 70 %, `claude` (orange) under 85 %, then `error` |
| 5 hours | `ide` (blue), `error` from 85 % |
| Week | `autoAccept` (violet), `error` from 85 % |
| Cache | `planMode` (teal), `warning` in its last five minutes, `error` when cold |
| Cost | dim |

Gauges fill to an eighth of a cell (`▏`…`▉`) over a `subtle` track. `→ lleno 16:40` follows the 5-hour figure at every width, and only when, at the
pace of the last hour, the window fills before it resets. The cache shows minutes and turns into
a clock for its last five, so the bar redraws once a minute until then. A survey in the band
hides the bar. The bar opens the band, so a short band scrolls the thumbnails and the
compaction proposal out of view before it.

### The work in hand

The work section shows the plan and the quality signals of the workboard mod, and the agents
at work, each as a grey label and a value in color. The one row shows the same figures after the
context, with its labels in capitals (`PLAN`, `COBERTURA`, `TESTS ✓`, `◔ 2`).

| In the frame | Reads | Color |
|---|---|---|
| `plan ▰▰▰▱▱▱▱▱ 4 de 12` | finished leaf tasks of the plan | `success` over a grey track |
| `plan ▱▱▱▱▱▱▱▱ 3 sin cerrar` | a plan with open tasks that nobody has moved for 10 minutes, with no turn running | `warning` |
| `CI 7/7`, `CI 2 fallos` | the PR's checks: all passed on the local head, or some failed. Checks still running, and checks that ran on a head other than the local one (edits or an unpushed commit), are not drawn | `success`, `error` in bold |
| `cobertura 82 %` | coverage of the changed lines | `success`; `warning` when a changed file is newer than the report or the report misses changed files |
| `tests ✓`, `tests ✗` | the newest run of each local test, type or lint tool in the last hour, whatever files it names | `success`, `error` in bold |
| `GitHub ✗` | `gh` failed where it should answer (no session, a timeout), so CI is unknown; never for a repository outside GitHub | `error` in bold |
| `2 agentes` | agents pending, running or waiting on their own background work | `autoAccept` |

A signal without data is not drawn. Short of room the work loses its words: the plan's gauge
goes from 8 pips to 4, each signal keeps only a mark in its color and the agents their count
(`plan ▰▱▱▱ 4/12  ●●●  ◔ 2`; `●` passed, `◌` in doubt, `✗` failed), then the plan keeps only its
count and the agents leave (`4/12 ●●●`). A failed signal keeps its words while the others are
bare marks, and loses them only in that last form. The one row with every figure and signal
needs 181 cells for its long form.

The plan and the quality signals come from the workboard mod through `$.workboard.summary`, a
noun that mod adds to the engine. Hud does not depend on it: without workboard the call throws,
hud catches it, and only the agents join the row.

Thumbnails draw 2×2 pixels a cell with quadrant blocks (`▘▝▖▗▚▞…`): each cell splits its four
pixels into the two groups that lose least color, as chafa does.

## What it reads, with which call, and what it costs

| Data | Call | Cost |
|---|---|---|
| Model and effort | `turn.step` of the main loop (subagents ignored), `$.session.model()` at start | none |
| Context, plan limits, cost | `session.measure` after each turn, `$.session.usage()` at start | none: no token, no request |
| Compaction window | `$.session.usage({ breakdown: "summary" })` at start, on a model switch and after each answer | none: a local estimate, no request |
| Plan and quality signals | `$.workboard.summary({ now })` each second, when the workboard mod is loaded | none: the mod answers from what it already holds |
| Agents at work | `$.agent.list()` each second | none |
| Cache countdown | the time of the last `turn.complete`; TTL 60 min with plan limits reported, 5 min without | none |
| Last answer's speed | `$.http.fetch` GET of the relay 1 s after each answer, behind Agentic OS's relay only; 2 s timeout; a newer read wins over an older one | one loopback request per answer |
| Pasted images | `$.prompt.read()` every 200 ms (pasting raises no event), then `sips` once per image | one `sips -g` and one `sips -z` per new image; nothing while the draft is unchanged |

It writes one file: `~/.cache/poneglyph/usage.json`, in ccstatusline's cache shape
(`sessionUsage`, `sessionResetAt`, `weeklyUsage`, `weeklyResetAt`), whenever the plan limits move.
Agentic OS reads it for its plan indicator. Nothing leaves the machine.

`HUD_CACHE_TTL_MIN` overrides the cache TTL.

## Where it draws

| Surface | Bar | Thumbnails |
|---|---|---|
| Terminal (any truecolor terminal, Agentic OS's xterm.js included) | ✓ | ✓ as a `Raster` of quadrant cells, four pixels per cell |
| Desktop Code tab | ✓, once the app joins | no (`Raster` is terminal-only; the draft is not polled) |
| VS Code, `-p`, cloud | no | no |

The desktop app starts its session as `-p` does (no surface, not interactive) and joins it
afterwards (`session.attach`); the mod comes up on that join.

The thumbnails need macOS `sips`; on other systems the band shows nothing extra and the tag stays in the draft.

## Load

Exercised on Claude Code 2.1.331. Poneglyph's root `.claude-plugin/marketplace.json` lists
the mod: enable `hud@poneglyph` in the machine overlay and run `sync-poneglyph`. Once the bar is
visible, remove `statusLine` from the settings so the two do not repeat each other.

## Verification

```sh
claude plugin validate plugins/hud
claude plugin test plugins/hud
bun test plugins/hud/tests/*.spec.ts
```

The engine tests stub the host and prove the trees, hooks, buttons and the usage file; they
do not prove how a real terminal paints.
