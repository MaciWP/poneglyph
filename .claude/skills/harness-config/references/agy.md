---
parent: harness-config
name: agy
description: Official pages, file locations, latest changes and known traps of Antigravity (agy).
---

# Antigravity (`agy`)

Pages: `https://antigravity.google/docs/<page>`. Guide installed with the CLI:
`~/.gemini/antigravity-cli/builtin/skills/agy-customizations/docs/`. Version: `agy --version`.
Project files go in `.agents/`, user files in `~/.gemini/config/`, with the same names in both.

| Type | Page | File |
|---|---|---|
| Skill, command | `skills`, `slash-commands` | `skills/<name>/SKILL.md`; each one is also `/<name>`, there is no command file |
| Agent | `subagents` | `agents/<name>.md` |
| Hook | `hooks` | `hooks.json` |
| MCP entry | `mcp` | `mcp_config.json`, key `mcpServers` |
| Plugin | `plugins` | `plugins/<name>/plugin.json` |
| Project memory | `rules` | `AGENTS.md` or `GEMINI.md`; user: `~/.gemini/config/AGENTS.md` (seen loading in 1.6.4, 2026-12-28) |
| Rule | `rules` | `rules/*.md` with `trigger` in the frontmatter |
| Settings, permissions | `settings`, `permissions` | `~/.gemini/antigravity-cli/settings.json` |
| Output style | none | none |
| Status line | `cli-statusline` | `~/.gemini/antigravity-cli/settings.json` |

## Latest changes

The newest 30, newest first. Replace `WORD` with the type in
lowercase (`skill`, `hook`, `rule`):

```bash
curl -sL https://antigravity.google/docs/changelog.md | awk '/^## /{s=$0} /^### \[v/{split($2,a,"]");v=substr(a[1],2)} s~/CLI/&&/^\* /&&tolower($0)~/WORD/{print v": "$0}' | head -30
```

## Traps

- A hook that exits with an error does not block. To block it prints `{"decision":"deny"}`.
- `ask` and `force_ask` from a hook do not stop a session started with `--dangerously-skip-permissions`;
  `deny` does. In `-p` both end in a denial.
- Hook output is strict camelCase JSON. PreToolUse and PostToolUse need `matcher` plus `hooks`; the
  other events take a flat list.
- A file in `rules/` without a valid `trigger` (`always_on`, `model_decision`, `glob` with `globs`,
  `manual`) is dropped without a warning.
- `CLAUDE.md` is never read. File permissions take a path, a folder or `*`, not a pattern.
- Stop answers `{"decision":"continue","reason":"…"}` to keep the turn going; `continuationActive` says it already did.
- `statusLine` in the settings runs a command; `stack_with_default` draws it under the native bar.
- `invocationNum` is 0 again when a subagent reports back, not only on a new message.
- `agy -p` takes its text as `-p="…"` when other flags follow.
- An instructions file is cut at 24,000 bytes. Past 20,000 tokens in total, the largest ones become links.
- Rules load from the start folder up to the root, never from subfolders, and only files directly in `rules/`.
- Hooks inside `antigravity-cli/settings.json` are not loaded.
- A misspelled tool name in a subagent can leave it hanging.
