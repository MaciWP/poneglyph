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
| `claude-api` | https://platform.claude.com/docs/en/release-notes/overview.md | 2026-12-22 | Notes to 2026-12-22 read in full; `models.md` |
| `prompting` | https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/ (`.md` pages) | 2026-12-31 | Opus 5.6 guide read except its last sections, Haiku 5.5 in full, Sonnet 5.6 to "Speed up webpage edits"; Fable 5.2 read earlier |
| `claude-code` | https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md | 2.1.358 | Added, Changed, Improved and Removed lines of 2.1.340 to 2.1.358 read; "Fixed", Windows, IDE and enterprise lines skipped. Postponed: `sandbox` (tried 2026-12-31 on 2.1.358: `bun test` fails with EPERM, Git over SSH and `gh` fail). Watch: hooks that rewrite tool input under auto mode (2.1.339: `router/agent-hooks.ts`); `PostToolUse` sees no output from a command moved to the background (2.1.352). `denyInsteadOfPrompting` is an F3 launcher task in `.claude/plans/045-factory-mode/plan.md`. Rejected earlier: `blockWritesOutsideWorkingDirectories` (memory and plans live outside the cwd), `CLAUDE_CODE_SUBAGENT_EFFORT` (Haiku already runs `medium`) |
| `blogs` | https://claude.dev/rss.xml · https://www.anthropic.com/engineering | 2026-12-21 | claude.dev: 2026-12-16 post read, 2026-12-21 post (Opus 5.6) in part; anthropic.com/engineering: titles to 2026-11-25, none about harness settings since 2026-11-06 |
| `codex` | https://learn.chatgpt.com/docs/changelog · https://github.com/openai/codex/releases | 0.180.0 | Release notes 0.179.0 and 0.180.0 read, 0.178.0 by topic; 0.181.0 has only alphas. Applied: `--effort` and `--web-search` replace the deprecated `-c` in `delegate.ts`; the interactive `codex` has no `--effort`, so its `-c` hint stays. The user keeps the new automatic approval reviewer (0.180.0) |
| `grok` | `~/.grok/docs/user-guide/` (ships with the CLI) | 1.0.122 | No changelog found for 1.0.113 to 1.0.122: the installed guide compared before and after, by topic (mostly Cursor hooks and Remote Control); web notes cover only 1.0.90 to 1.0.96 and the 2.0.x channel (not installed). Workflows have two routes, shell (`.rhai`) and daemon (`.js`): `28-moving-from-rhai-workflows.md` |
| `antigravity` | `agy changelog` (the web page stops at 1.5.30) · `~/.gemini/antigravity-cli/builtin/` (ships with the CLI) | 1.6.7 | 1.6.0 to 1.6.7 read from `agy changelog` (long lines cut), 1.5.31 to 1.5.x by topic; nothing to adopt. An `ask` rule now beats a saved `allow` (1.6.2) |
| `freehand` | https://github.com/microsoft/FreeHand/blob/main/CHANGELOG.md | 0.2.2 | 0.1.6 to 0.2.2 read in full; installed updated 0.1.5 to 0.2.2 |
| `deepseek` | https://github.com/deepseek-ai/deepseek-harness/releases | 0.4.0-rc.1 | Starting point, 2026-12-28: docs read by type, release notes unread, `dsh` not installed; 0.4.0-rc.2 is out, unread |
| `openai-prompting` | https://developers.openai.com/api/docs/guides/latest-model.md · https://learn.chatgpt.com/guides/ | GPT-6.3 Astra | Starting point, 2026-12-28: that guide, "Prompting GPT-6.2 in Codex" and Codex best practices read; no Codex guide for 6.3 yet |
| `gemini-prompting` | https://aistudio.google.com/docs/latest-model.md · https://aistudio.google.com/docs/prompting-strategies.md | Gemini 4 Carbon | Starting point, 2026-12-28: agent and principles sections of the strategies page and the prompting tips of the Carbon developer guide |
