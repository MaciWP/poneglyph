---
parent: harness-config
name: dsh
description: Official pages, file locations, latest changes and known traps of DeepSeek Harness (dsh).
---

# DeepSeek Harness (`dsh`)

Pages: `https://github.com/deepseek-ai/deepseek-harness/blob/master/<page>.md`. Version:
`dsh --version`. Developer preview: it announces breaking changes, so check again after every update.
Everything is a plugin row in a YAML patch. `$DSH_HOME` is `~/.dsh`; a **profile patch** is
`$DSH_HOME/profiles/<name>/cordis.patch.yml`, and `$DSH_HOME/cordis.patch.yml` covers every profile.

| Type | Page | File |
|---|---|---|
| Skill | `docs/subsystems/skills` | `.dsh/skills/`, `.agents/skills/` (project); `~/.dsh/skills/`, `~/.agents/skills/` (user) |
| Command | `docs/subsystems/commands` | No command file: a plugin registers it |
| Agent | `packages/preset/agent-preset/README` | No agent file: a preset row in a patch |
| Hook | `packages/experimental/hooks-claude-code/README`, `…/hooks-codex/README` | Row that points `configPath` at a Claude Code or Codex hooks file; experimental |
| MCP entry | `packages/mcp/mcp-client/README` | One `@deepseek-ai/dsh-mcp-client` row per server |
| Plugin | `docs/user/develop/basic/publish` | `dsh plugin --profile <name> add <package>` |
| Project memory | `packages/context/agent-instructions/README` | `AGENTS.md`, `CLAUDE.md`; user: `~/.dsh/AGENTS.md`, then `~/.agents/AGENTS.md` |
| Rule | none found | Use `AGENTS.md` |
| Settings | `docs/config-catalog` | Profile patch; `dsh --profile <name> --dump-config` shows the result |
| Permissions | `docs/subsystems/permission-presets` | Presets of sandbox plus approval, in a patch |
| Output style | `packages/preset/persona/README` | No style file: a persona row changes the system prompt |
| Status line | none found | none found |

## Latest changes

The newest 30, newest first. Replace `WORD` with the type in
lowercase (`skill`, `hook`, `rule`):

```bash
gh api 'repos/deepseek-ai/deepseek-harness/releases?per_page=30' --jq '.[]|.tag_name as $v|.body|split("\n")[]|select(test("^[-*] "))|"\($v): \(.)"' | grep -i 'WORD' | head -30
```

## Traps

Read in its docs on 2026-12-28, not run here.

- It uploads the session log to DeepSeek by default when the official API is used. To stop it, a patch
  row with `id: session-log-deepseek` and `config: { enabled: false }`. Never company data before that.
- Telemetry is separate: any non-empty `DSH_TELEMETRY_DISABLED` turns it off, even `0`.
- A patch replaces the whole `config` of a row. Repeat every key you want to keep.
- The Claude Code hooks bridge covers 7 events. `PreToolUse` can deny or ask, but `updatedInput` is
  ignored, and a hook that crashes does not block.
- `SKILL.md` is read one level deep: no nested skill folders.
- Its own safety notice says the sandbox and approvals do not guarantee isolation.
