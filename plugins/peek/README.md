# Peek

Native Claude Code mod: rest the pointer on a file link in a reply and a small window by the pointer
shows the file. A click still does what it did: Claude Code opens text and images in the session's
folder beside the chat.

It needs vista, which turns the paths a reply names into links, and macOS in fullscreen mode. It
stands down inside Agentic OS (`AOS_TERMINAL_RUN`), which shows its own card, and over SSH, where
the window would open on another desktop.

| File | The window shows |
|---|---|
| code, text | 20 lines around the one the link names, coloured |
| Markdown | the page as it reads; its source when the link names a line |
| CSV, TSV | the first rows in columns |
| ZIP, JAR, tar | its first entries |
| folder | its first entries |
| image, PDF, video, Word, Excel, PowerPoint, RTF, ODT and what else Quick Look draws | its picture |
| a file made to hold a secret (`.env`, `.ssh/`, `*.pem`, a private key…) | its name, size and age only |
| anything else | its icon, name, kind, size and age |

## How it works

- `hooks/register.tsx` draws the paragraphs and lists that hold a `file:` link; every other block
  stays Claude Code's Markdown. It must run after vista and robin, so it comes last in
  `enabledPlugins`: it reads the links vista wrote and never sees the line robin took.
- `hooks/link.tsx` is the link. Claude Code opens a `Link` inside a `Client` only while that Client
  has no pointer listener, so it listens until the pointer rests 80 ms, asks for the window, stops,
  and listens again once the window is gone. A click inside those 80 ms
  opens the file's own app, or selects it in Finder when it could run (a script, an app, an unknown type).
- `hooks/window.ts` is the window, a JavaScript for Automation program. The Client no longer hears
  the pointer, so the program watches it: the window closes when the pointer leaves the link, or on
  a key, a click, a scroll, another app in front, or after a minute. It never takes the focus.

Limits: a path inside a table or a callout is vista's drawing and keeps its link with no preview. So
does one in a list whose items hold code, a table, a quote or a second paragraph, and any path in a
reply piece with links by reference.
The terminal does not say how many pixels a cell takes, so the window may outlast the pointer by a
few cells to the side of a link.

## Load

The root `.claude-plugin/marketplace.json` lists the mod. Enable `peek@poneglyph` in the machine
overlay, run `sync-poneglyph`, then `claude plugin install peek@poneglyph`.

## Tests

```sh
bun test ./plugins/peek/tests/*.spec.ts
claude plugin test plugins/peek
```

## Credits

`hooks/markdown.ts`, `hooks/code.ts` and most of `hooks/window.ts` come from
[quick-peek](https://github.com/midudev/better-claude) 0.2.0 by Miguel Ángel Durán (midudev), MIT.
Its licence is in `LICENSE`.
