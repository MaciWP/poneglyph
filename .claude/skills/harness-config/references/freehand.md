---
parent: harness-config
name: freehand
description: Official pages, file locations, latest changes and known traps of FreeHand.
---

# FreeHand

Pages: `https://github.com/microsoft/FreeHand/blob/main/docs/<page>.md`. Version:
`freehand --version`. Alpha: check again after every update.

| Type | Page | File |
|---|---|---|
| Skill | `usage` §Skills | `~/.freehand/skills/`, `~/.agents/skills/`; in a trusted folder also `.freehand/skills/` |
| Command | `usage` | `~/.freehand/commands/*.md` |
| Hook | `config` | `hooks` in `~/.freehand/config.json`, user only; only `pre_bash` blocks |
| MCP entry | `usage` §MCP servers | `freehand mcp add`; `mcp_servers` in the same file |
| Project memory | `usage` | `AGENTS.md`, or `CLAUDE.md` where there is none |
| Settings | `config` | `~/.freehand/config.json` |
| Agent, plugin, rule, permission list, output style | none | none; it has no sandbox and never asks |

## Latest changes

The newest 30, newest first. Replace `WORD` with the type in
lowercase (`skill`, `hook`, `rule`):

```bash
curl -s https://raw.githubusercontent.com/microsoft/FreeHand/main/CHANGELOG.md | awk '/^## /{v=$2} /^- /&&tolower($0)~/WORD/{print v": "$0}' | head -30
```

## Traps

- Only `pre_bash` can stop anything: exit 2 with the reason on stderr. The model never sees what the
  other hooks print.
- Without a trusted folder, neither `AGENTS.md` nor the project skills load.
- The sync writes its skills as cards with 250 characters of description: the first sentence decides.
