# Vista

Native Claude Code mod that gives answers a visual, interactive form in the transcript. The
model calls one tool, `show`, with plain data; the mod draws it.

| kind | Draws | Interaction |
|---|---|---|
| `compare` | 2-4 options side by side, one tab per topic (up to 6; the active one a filled pill), the winner of each row marked `✓`, an optional verdict | a click on a tab switches the table |
| `cards` | a ranking of 1-5 items, best first: rank in a pill (the first in the accent), name, badge, metric, detail and a thumbnail of a local image (2×2 pixels a cell) | none |
| `draft` | text to copy (PR, commit, email, message): optional subject over the exact body | **Copiar** copies subject and body |

## Markdown in replies

Vista also redraws three markdown blocks in the model's replies, with the same components:

| Block | Drawn as |
|---|---|
| GFM table | at most 100 columns wide. While every cell fits on one line, the comparison table: bold accent header over a rule and a bold first column. Once a cell wraps (or columns get too narrow), a list: the first column's name on top, then each row behind an accent bar, its label in bold and each value under it with its column name at one fixed width, so values line up |
| `> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]` | a framed note in its tone, its body still markdown |
| flat task list (`- [x]`, `- [ ]`) | a checklist under a progress bar and its count (`1 de 2 hechas`); done items struck through |

A reply with none of them, and no path or URL to link (below), is left untouched. Code fences are never looked into, and an
incomplete or nested block stays text. The text around a block goes back to Claude Code piece
by piece (`next()`), so the reply keeps its bullet and a mod after vista, such as
robin boxing the ROBIN line, still acts on it. A reply is redrawn only once its turn ends, so a
table being written never flickers; summaries are left alone. Cell text loses its inline marks
(bold, italics, code), since a table cell is plain text. A cell with a link (a markdown link, an
autolink or a bare URL), in a GFM table or a `compare`, whether value, label or column name, keeps
its markdown and is drawn with the engine's `Markdown`, so the link opens on a click. The winner
keeps only its green `✓` in front: `Markdown` takes no colour or weight. A column name that
truncates stays on one row in a clipping box. The grid-or-list choice measures the raw markdown,
never shorter than what `Markdown` draws, even where the terminal shows each link's text then its
URL (a `file:` link counts as its text alone); the list's accent bar counts only the link's text, as a terminal with hyperlinks draws it.

### Paths and URLs

A code span that names a file, a folder or a URL (`` `hooks/core.ts:46` ``, `` `judge.ts` ``,
`` `http://localhost:4317` ``) is rewritten as a link before anything is drawn, so it shows in the
link colour, underlined where the terminal underlines links, instead of the colour of any code. It
covers the text, tables, callouts and robin's box; a checklist stays plain.

- A path counts when it exists, from the session's folder or the project's, or when it is the end
  of exactly one file git lists (tracked or not ignored). Anything else (`origin/main`, `/clear`,
  a `spec.md` the project has twice) stays code.
- The link is `file://<absolute>#L<line>`. In the fullscreen interface a click opens Claude Code's
  own file pane at that line; the terminal decides what other clicks do.
- Fences, indented code and links the reply already has are never touched.
- Only in a terminal that takes OSC 8 links (`FORCE_HYPERLINK`, which Agentic OS sets, or iTerm,
  WezTerm, Ghostty, kitty, VS Code and Zed): elsewhere Claude Code would write the address after
  every path. The desktop keeps the reply as written.
- A mod that draws paths itself, such as quick-peek, finds them already linked. Where two pieces of
  a reply would still carry the same Client key, all but the last are drawn as plain markdown.
- Paths are looked up once, apart from the drawing (one `stat` each and one `git ls-files` a reply).

`show` is only for what markdown cannot do: tabs, thumbnails and Copiar. Running, failed, interrupted or malformed calls keep Claude Code's own row, and the
result row under a shown component is one dim line.

Without a mouse, `/vista` opens the last component in a focused pane and `/vista <n>` the nth
of the conversation; there the tabs answer to `1`-`6` and Copiar to `c`.

A narrow transcript (a value column under 12 cells) stacks each comparison row: the label,
then one `option: value` line per option, so no word is broken.

## When the model calls it

The tool's description alone made the model see it and never call it (0 of 8 prompts). A fixed
line added to every prompt (`prompt.submit`) fixes that: in a judgement run of 8 prompts on
Haiku and Sonnet, it called `show` for the 4 comparisons, rankings and drafts and stayed in
markdown for a yes/no, an explanation, a `git status` and a list of steps (16 of 16). That run
used `claude -p`, before vista stopped registering itself where nothing is drawn; repeat it in
an interactive session. A
malformed call returns the exact field to fix, and the model retries.

Known misses: after a web search, a ranking may still come back as a markdown list, and a
model may repeat the data in prose after the component.

## What it costs

The tool is deferred: only its name is in every request, and the fixed context line tells the
model to load it with ToolSearch before the first call. Pinning the schema with `isDeferred: false`
had measured about 1,200 tokens per request, schema plus line (20,957 against 19,721 input tokens on
Haiku for the same prompt), for 30 uses in 190 sessions over 14 days. A comparison payload is about 1,500 characters of output.

Thumbnails need macOS `sips`: an image of up to 20 MB is scaled into a temporary BMP, read
and removed. Elsewhere the card names the file instead.

## Where it draws

| Surface | Components | Thumbnails |
|---|---|---|
| Terminal (Agentic OS's xterm.js included) | ✓ | ✓ as a `Raster` of quadrant cells |
| Desktop Code tab | ✓, once the app joins; no ⏺ gutter, no keyboard hints | no (`Raster` is terminal-only) |
| `-p`, SDK, consultations, mobile | not registered: no tool, no context line, plain markdown | no |

The desktop app starts its session as `-p` does (no surface, not interactive) and joins it
afterwards (`session.attach`); the mod comes up on that join.

## Load

Requires Claude Code 2.1.292 or later. Poneglyph's root `.claude-plugin/marketplace.json` lists
the mod: enable `vista@poneglyph` in the machine overlay and run `sync-poneglyph`.

`hooks/raster.ts` is a copy of hud's: a plugin installs alone and cannot import another. A
test fails when the two differ.

## Verification

```sh
claude plugin validate plugins/vista
claude plugin test plugins/vista
bun test plugins/vista/tests/*.spec.ts
```

The engine tests prove the trees, the tab switch, Copiar, the pane, every state that keeps
the original row, and replies redrawn only after their turn with the text still passed on; they do not prove how a real terminal paints.
