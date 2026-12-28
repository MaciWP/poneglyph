---
parent: harness-config
name: claude-code
description: Official pages, file locations, latest changes and known traps of Claude Code.
---

# Claude Code

Index: https://code.claude.com/docs/llms.txt. Pages: `https://code.claude.com/docs/en/<page>.md`.
Version: `claude --version`. Which type to use: `features-overview`.

| Type | Page | File |
|---|---|---|
| Skill, command | `skills` | `.claude/skills/<name>/SKILL.md`; `.claude/commands/*.md` still works |
| Agent | `sub-agents` | `.claude/agents/<name>.md` |
| Hook | `hooks` | `hooks` key in settings |
| MCP entry | `mcp` | `.mcp.json` (project); `~/.claude.json` (user), not `settings.json` |
| Plugin | `plugins/overview`, `plugins-reference` | `.claude-plugin/plugin.json` |
| Mod | `plugins/mods/overview`; also `create`, `events`, `interface`, `api`, `reference`, `test`, `troubleshoot` | `hooks/hooks.json` and its code file, inside a plugin |
| Project memory, rule | `memory` | `CLAUDE.md`; `.claude/rules/*.md` |
| Settings, permissions, env | `settings-reference`, `permissions`, `env-vars` | `settings.json`, `settings.local.json` |
| Output style, status line | `output-styles`, `statusline` | `.claude/output-styles/*.md`; `statusLine` key |

## Latest changes

The newest 30, newest first. Replace `WORD` with the type in
lowercase (`skill`, `hook`, `mods:`, `claude\\.md`):

```bash
curl -s https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md | awk '/^## /{v=$2} /^- /&&tolower($0)~/WORD/{print v": "$0}' | head -30
```

## Traps

- One invalid key can make the whole settings file be skipped.
- With `name-only`, the main model sees no description: changing it only affects Log Pose and the router.
- Agent changes need a new session. An agent cut by `maxTurns` comes back as completed, with no report.
- Permission rules match by prefix: `git -C <dir> push` escapes a rule for `git push`. A net, not a wall.
- `defaultMode: "bypassPermissions"` is ignored in project settings.
- `.env` files are not read.
- `@` imports stop at four hops. A `CLAUDE.md` in the folder keeps `AGENTS.md` from loading by default.
- A rule with `paths` loads when a matching file is read or edited with the tools, not through `sed`. Linked
  from outside the project it does not load: put it in `~/.claude/rules/`.
- An output style file is read at start: restart after editing it. In it, `keep-coding-instructions` is `false` by default and removes the coding prompt.
