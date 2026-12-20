---
parent: harness-config
name: lookup
description: Live official-docs recipe per host. Fetch now. Local pack text is snapshot plus gotchas, not the live law.
---

# Lookup: live official docs

No fetcher script (D22). Date-stamp every fetch. Unreachable → use the pack snapshot and say so.

## Indexes (fetch these, then open the type page)

| Surface | Index | Type page for skills (T1) | CLI / path check |
|---|---|---|---|
| Portable (Agent Skills) | https://agentskills.io/llms.txt | https://agentskills.io/specification | Optional: `skills-ref validate ./<skill>` |
| Claude Code | https://code.claude.com/docs/llms.txt | https://code.claude.com/docs/en/skills | `claude --help`; settings: https://code.claude.com/docs/en/settings-reference |
| Codex | https://developers.openai.com/codex · https://learn.chatgpt.com/llms.txt | https://learn.chatgpt.com/codex/build-skills.md | `$skill-creator`; `~/.codex/config.toml` |
| Grok Build | https://docs.x.ai/build/overview | Installed `~/.grok/docs/user-guide/08-skills.md` | `grok inspect` |
| Antigravity (`agy`) | https://antigravity.google/docs/ (subagents, hooks, skills pages) | Installed `~/.gemini/antigravity-cli/builtin/skills/agy-customizations/docs/skills.md` | `agy --help`; `~/.gemini/config/` |
| FreeHand | https://github.com/microsoft/FreeHand (README, source) | No skills page: it reads `~/.freehand/skills/` | `freehand --help`; `~/.freehand/config.json` |

Conflict: portable Agent Skills wins for the nucleus (`name`, `description`, body, `references/`). Host extensions stay in that host's column. A conflict between live doc, pack snapshot, and installed CLI is reported with provenance; never updated in silence.

## How to record a fetch

```text
Fetched: <URL or path>
Date: YYYY-MM-DD
Result: unchanged | changed (<what>) | unreachable (using snapshot from <date>)
```

## Last fetch (this pack)

| Surface | Date | CLI / stamp | Result |
|---|---|---|---|
| Agent Skills spec | 2026-09-10 | n/a (web spec) | `name` ≤64 kebab matching dir; `description` ≤1024; SKILL.md <500 lines guidance; refs one level |
| Claude skills | 2026-09-10 | `claude --help` | `skillOverrides` per-skill visibility; listing `description`+`when_to_use` 1536; live reload of `SKILL.md` |
| Codex build-skills | 2026-09-10 | `codex --version` | listing ≤2% or 8000 chars; `[[skills.config]]` `path` + `enabled = false`; `$skill-creator` |
| Grok 08-skills.md | 2026-09-10 | `grok --version` / installed user-guide | `[skills] disabled`; `when-to-use`; `model`/`effort` applied; `grok inspect` |

## Upstream marks

The one record of how far upstream changes were reviewed. `whats-new` reads it and moves a
row only after the user reviews that source; other docs point here instead of keeping a stamp.

| Source | Location | Reviewed up to | Evidence |
|---|---|---|---|
| `claude-api` | https://platform.claude.com/docs/en/release-notes/overview.md | 2026-12-16 | Notes to 2026-12-16 read in full: Sonnet 4.5 retired and Opus 4.5 deprecated, neither referenced here; `model-uplift-playbook.md` §4 |
| `prompting` | https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/ (`.md` pages) | 2026-11-10 | Fable 5.2 read in full; Opus, Sonnet and Haiku 5.5 searched by topic only |
| `claude-code` | https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md | 2.1.348 | 2.1.323 to 2.1.348 read by summarising agents plus a keyword pass. Applied: a binding order goes in `CLAUDE.md` or a rule, not memory (2.1.348). Watch: hooks that rewrite tool input under auto mode (2.1.339: `bash-output-shaper.ts`, `router/agent-hooks.ts`). `denyInsteadOfPrompting` is an F3 launcher task in plan 045 `tasks/index.md`. Rejected earlier: `blockWritesOutsideWorkingDirectories` (memory and plans live outside the cwd), `CLAUDE_CODE_SUBAGENT_EFFORT` (Haiku already runs `medium`). Gap: installed 2.1.351; a 2.1.351 session listed the built-in `web-fetch` agent as unavailable, not yet in a read changelog |
| `blogs` | https://claude.dev/rss.xml · https://www.anthropic.com/engineering | 2026-12-08 | claude.dev posts to 2026-12-08 read (chaos-loop skipped); anthropic.com/engineering to 2026-11-13, the 2026-11-25 post title not extracted |
| `codex` | https://learn.chatgpt.com/docs/changelog | 0.177.4 | Changelog to 0.177.4 = installed; 0.178.0 unread. `-c` is deprecated since 0.175, but the keys Poneglyph passes are still accepted |
| `grok` | `~/.grok/docs/user-guide/` (ships with the CLI) | 1.0.112 | Installed docs (2026-12-13) by topic; web notes cover only 1.0.90 to 1.0.96 and the 2.0.x channel (not installed). Applied: shell and daemon workflow routes in `t08-workflow.md` |
| `antigravity` | https://antigravity.google/docs/changelog · `~/.gemini/antigravity-cli/builtin/` (ships with the CLI) | 1.5.30 | First review: 1.5.0 to 1.5.30 by release summary; 1.5.31 absent from the page |
| `freehand` | https://github.com/microsoft/FreeHand/blob/main/CHANGELOG.md | 0.1.5 | First review, read in full; installed updated 0.1.3 to 0.1.5 |
