# Vista

Native Claude Code mod that redraws a finished reply: tables that read well, and paths and URLs that
open on a click. It adds nothing to what the model reads: no tool, no line in the prompt.

| In the reply | Drawn as |
|---|---|
| GFM table | at most 100 columns wide. While every cell fits on one line, a grid: bold accent header over a rule, bold first column. Once a cell wraps, a list: each row behind an accent bar, its label in bold and each value under it with its column name at one fixed width |
| `` `hooks/core.ts:46` ``, `` `judge.ts` ``, `` `http://localhost:4317` `` in a code span | a link, in the link colour |

Everything else goes back to Claude Code piece by piece through `next()`, so a later mod, such as robin
boxing the ROBIN line, still acts on it. A reply is redrawn only once its turn
ends, so a table being written never flickers. Summaries are left alone. Where nothing is drawn (`-p`,
the SDK) the reply stays markdown.

## Tables

A cell is plain text and loses its inline marks (bold, italics, code). One that holds a link keeps its
markdown and is drawn with the engine's `Markdown`, so the link opens. The grid-or-list choice measures
the raw markdown; a `file:` link counts as its text alone. An indented table, in a list or as code, stays
Claude Code's.

## Paths and URLs

- A path counts when it exists, from the session's folder or the project's, or when it is the end of
  exactly one file git lists. Anything else (`origin/main`, `/clear`, a `spec.md` the project has twice)
  stays code.
- The link is `file://<absolute>#L<line>`. In fullscreen a click opens Claude Code's file pane at that
  line; the terminal decides what other clicks do.
- Fences, indented code and links the reply already has are never touched.
- Only in a terminal that takes OSC 8 links (`FORCE_HYPERLINK`, which Agentic OS sets, or iTerm, WezTerm,
  Ghostty, kitty, VS Code and Zed): elsewhere Claude Code would write the address after every path. The
  desktop keeps the paths as written.
- Paths are looked up once, apart from the drawing: one `stat` each and one `git ls-files` a reply.

## Load

Poneglyph's root `.claude-plugin/marketplace.json` lists the mod: enable `vista@poneglyph` in the machine
overlay and run `sync-poneglyph`. Claude Code loads it from this folder, so an edit reaches every new
session at once.

## Verification

```sh
claude plugin validate plugins/vista
claude plugin test plugins/vista
bun test ./plugins/vista/tests/*.spec.ts
```

The tests prove the trees and the calls, not how a terminal paints them: look at one session too.
