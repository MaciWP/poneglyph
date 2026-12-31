---
parent: harness-config
name: lookup
description: How far the upstream changes of each harness and model guide were reviewed. Read by the catch-up mode.
---

# Lookup: review marks

## Upstream marks

The one record of how far upstream changes were reviewed. The catch-up mode of `SKILL.md` reads
it and moves a row only after the user reviews that source; other docs point here instead of
keeping a stamp.

| Source | Location | Reviewed up to | Evidence |
|---|---|---|---|
| `claude-api` | https://platform.claude.com/docs/en/release-notes/overview.md | 2026-12-16 | Notes to 2026-12-16 read in full: Sonnet 4.5 retired and Opus 4.5 deprecated, neither referenced here; `models.md` |
| `prompting` | https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/ (`.md` pages) | 2026-11-10 | Fable 5.2 read in full; Opus, Sonnet and Haiku 5.5 searched by topic only |
| `claude-code` | https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md | 2.1.358 | 2.1.349 to 2.1.358 filtered by keyword over the full file, Windows, IDE and cloud entries skipped; nothing to adopt. Watch: hooks that rewrite tool input under auto mode (2.1.339: `router/agent-hooks.ts`); `PostToolUse` sees no output from a command moved to the background (2.1.352). `denyInsteadOfPrompting` is an F3 launcher task in `.claude/plans/045-factory-mode/plan.md`. Rejected earlier: `blockWritesOutsideWorkingDirectories` (memory and plans live outside the cwd), `CLAUDE_CODE_SUBAGENT_EFFORT` (Haiku already runs `medium`) |
| `blogs` | https://claude.dev/rss.xml · https://www.anthropic.com/engineering | 2026-12-08 | claude.dev posts to 2026-12-08 read (chaos-loop skipped); anthropic.com/engineering to 2026-11-13, the 2026-11-25 post title not extracted |
| `codex` | https://learn.chatgpt.com/docs/changelog · https://github.com/openai/codex/releases | 0.180.0 | Release notes 0.178.0 to 0.180.0 searched by topic. Applied: `--effort` and `--web-search` replace the deprecated `-c` in `delegate.ts`; the interactive `codex` has no `--effort`, so its `-c` hint stays. The user keeps the new automatic approval reviewer (0.180.0) |
| `grok` | `~/.grok/docs/user-guide/` (ships with the CLI) | 1.0.112 | Installed docs (2026-12-13) by topic; web notes cover only 1.0.90 to 1.0.96 and the 2.0.x channel (not installed). Workflows have two routes, shell (`.rhai`) and daemon (`.js`): `28-moving-from-rhai-workflows.md` |
| `antigravity` | `agy changelog` (the web page stops at 1.5.30) · `~/.gemini/antigravity-cli/builtin/` (ships with the CLI) | 1.6.7 | 1.5.31 to 1.6.7 filtered by topic from `agy changelog`; nothing to adopt. An `ask` rule now beats a saved `allow` (1.6.2) |
| `freehand` | https://github.com/microsoft/FreeHand/blob/main/CHANGELOG.md | 0.1.5 | First review, read in full; installed updated 0.1.3 to 0.1.5 |
| `deepseek` | https://github.com/deepseek-ai/deepseek-harness/releases | 0.4.0-rc.1 | Starting point, 2026-12-28: docs read by type, release notes unread, `dsh` not installed |
| `openai-prompting` | https://developers.openai.com/api/docs/guides/latest-model.md · https://learn.chatgpt.com/guides/ | GPT-6.3 Astra | Starting point, 2026-12-28: that guide, "Prompting GPT-6.2 in Codex" and Codex best practices read; no Codex guide for 6.3 yet |
| `gemini-prompting` | https://aistudio.google.com/docs/latest-model.md · https://aistudio.google.com/docs/prompting-strategies.md | Gemini 4 Carbon | Starting point, 2026-12-28: agent and principles sections of the strategies page and the prompting tips of the Carbon developer guide |
