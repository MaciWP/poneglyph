---
parent: harness-config
name: codex
description: Official pages, file locations, latest changes and known traps of Codex.
---

# Codex

Index: https://learn.chatgpt.com/llms.txt. Pages: `https://learn.chatgpt.com/docs/<page>.md`.
Version: `codex --version`.

| Type | Page | File |
|---|---|---|
| Skill | `build-skills` | `.agents/skills/` (project), `~/.agents/skills/` (user) |
| Command | `custom-prompts` | Deprecated: write a skill, invoked as `$name` |
| Agent | `agent-configuration/subagents` | `.codex/agents/*.toml`: TOML, never markdown |
| Hook | `hooks` | `~/.codex/hooks.json`, `.codex/hooks.json`, or `[hooks]` in `config.toml` |
| MCP entry | `extend/mcp` | `[mcp_servers.<name>]` in `config.toml` |
| Plugin | `build-plugins` | See the page |
| Project memory | `agent-configuration/agents-md` | `AGENTS.md`; `AGENTS.override.md` wins |
| Rule | `agent-configuration/rules` | `.codex/rules/*.rules` allow or forbid commands; written rules go in `AGENTS.md` |
| Settings, permissions | `config-file/config-reference`, `permissions` | `~/.codex/config.toml` |
| Output style | none | none |
| Status line | `config-file/config-reference` | `tui.status_line`, a list of item ids |

## Latest changes

The newest 30, newest first. Replace `WORD` with the type in
lowercase (`skill`, `hook`, `rule`):

```bash
gh api 'repos/openai/codex/releases?per_page=60' --jq '.[]|select(.prerelease|not)|.tag_name as $v|.body|split("\n")[]|select(startswith("- "))|"\($v): \(.)"' | grep -i 'WORD' | head -30
```

## Traps

- A new or changed hook does not run until it is trusted in `/hooks`.
- `null` in the status line is only the notation of the docs, and the file stops loading. To turn it
  off write `tui.status_line = []`.
- The docs name `~/.agents/skills`; the sync still uses `~/.codex/skills`, the older path. If Codex
  stops listing the skills, look here first.
- It has no rules by path. `AGENTS.md` loads only from the root down to the folder where it starts, and is
  cut at 32 KiB in total (`project_doc_max_bytes`).
- `project_doc_fallback_filenames` works at the top level of `config.toml`; under a project's table it is
  ignored. `codex debug prompt-input -c key=value x` prints what the model would receive, at no cost,
  but not how the skill list is cut: for that read a real session.
- `codex exec` waits for stdin when it is not a terminal: add `</dev/null`.
- Since 0.176 the model's initial list has only names and paths, so the name must say the task.
  `omit_skill_descriptions = false` under `[features]` brings descriptions back. A list over its budget
  still drops skills.
- PreToolUse also fires for commands run inside its `exec` program, as `Bash` or `apply_patch` (the patch is in
  `command`). `permissionDecision: "ask"` is not supported: the hook counts as failed and the call runs.
- `spawn_agent` fires PreToolUse; the hosted web search does not. A Stop `systemMessage` reaches only the user.
- A subagent shares its lead's `session_id`; `agent_id` tells them apart.
