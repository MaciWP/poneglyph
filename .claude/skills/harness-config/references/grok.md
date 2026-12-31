---
parent: harness-config
name: grok
description: Official pages, file locations, latest changes and known traps of Grok Build.
---

# Grok Build

Guide installed with the CLI: `~/.grok/docs/user-guide/`. Web: https://docs.x.ai/build/overview.
Check: `grok inspect` shows what loaded and from where. It also reads `.claude/` skills, commands,
rules and hooks while compatibility is on.

| Type | Guide | File |
|---|---|---|
| Skill, command | `08-skills.md` | `.grok/skills/`, `.agents/skills/`; `commands/*.md` |
| Agent | `16-subagents.md` | `.grok/agents/*.md`; personas are another type |
| Hook | `10-hooks.md` | `.grok/hooks/*.json` |
| MCP entry | `07-mcp-servers.md` | `[mcp_servers.<name>]` in `config.toml` |
| Plugin | `09-plugins.md` | `.grok/plugins/` |
| Project memory, rule | `12-project-rules.md` | `AGENTS.md`, `CLAUDE.md`; `.grok/rules/*.md` |
| Settings, permissions | `26-config-reference.md`, `22-permissions-and-safety.md` | `~/.grok/config.toml`; the project file takes only a few sections |
| Output style | none | none; `06-theming.md` is only colours |
| Status line | `25-status-line.md` | `[ui.status_line]`, user file only |

## Latest changes

No public changelog of the CLI was found. Read the guide installed with it, which matches the installed
version, and `grok update` for the version on offer. API and models: https://docs.x.ai/developers/release-notes.md.

## Traps

- It ignores what passive hooks print, so the duty also goes in the doctrine.
- `CLAUDE.md` and `AGENTS.md` in one folder are both loaded.
- Unknown keys in `config.toml` are only reported by `grok inspect`.
