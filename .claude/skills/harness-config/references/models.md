---
parent: harness-config
name: models
description: What frontier models need from the text of any piece, and where each provider publishes the guide for the model in use.
---

# What the models need

For any piece whose text a model follows: `CLAUDE.md`, rule, skill, output style, agent, hook message.

## What the current guides ask for

Taken from the Anthropic, OpenAI and Google guides. No row contradicts another provider's guide.

| Write | Not |
|---|---|
| The result wanted and how it will be checked | Every step of a job the model already knows |
| The reason next to the rule, so it covers cases you did not list | A bare order |
| What to do, with its limits: "ask before deleting files" | "Never", unless it has no exceptions: it is taken literally |
| Only what the model cannot find in the code or already knows | Tutorials, copies of docs, advice such as "write clean code" |
| A normal tone, "use X when…" | CRITICAL, MUST, "if in doubt, use X": recent models overdo it |
| Which steps need approval and which do not | "Be careful", "be more autonomous" |
| An example or two where the format matters | Three paragraphs describing the format |
| One word for each thing, one format in the file | Synonyms, mixed structures |

Three habits follow:

- **Remove before adding.** Each generation needs fewer instructions. Old rules about verbosity,
  thinking harder, delegating or formatting now cost quality or tokens.
- **Depth is a setting.** Change the effort level, not the prose, to get more or less thinking.
- **Change one thing and compare** on the same real requests. No difference: keep the shorter text.

## The guide for the model in use

These pages change with every model, so find the current one; do not trust a name written here or
remembered. Look up the model first: the session, `settings.global.json`, or the harness's settings.

| Provider | Find the current guide |
|---|---|
| Anthropic | Table "Model-specific guidance" in https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices.md |
| OpenAI | https://developers.openai.com/api/docs/guides/latest-model.md, and `Prompting GPT` in https://learn.chatgpt.com/llms.txt for Codex |
| Google | https://aistudio.google.com/docs/latest-model.md, its "What's new" and developer guides; general: https://aistudio.google.com/docs/prompting-strategies.md |
| xAI | No text prompting guide found. Closest: https://docs.grok.com/build/agents-window/agent-sdk/reference/instructions.md |
| DeepSeek | None found. Use the table above |

What the last read of each guide changed here (how far each was read: [lookup.md](lookup.md) §Upstream marks):

| Model | Watch for | Do |
|---|---|---|
| Opus 5.6 | A level thinks less than the same one on 5.5; may start before saying the plan; may stop over minor side effects; long slow commands; terse writing | Test levels again; ask for a one-line plan first; say what needs approval and what does not; drop style rules that cut grammar |
| Sonnet 5.6 | API default `medium` (5.5: `high`); follows format rules to the letter; may change what nobody asked for | Recheck old format rules; ask for the smallest change |
| Haiku 5.5 | At `low`, skips searches and checks and stops early; may ignore a message typed mid-task; refuses to write out its reasoning | Use `medium`; give today's date with a search tool; name the check to run |
| Fable 5.2 | Stops early at `low` and `medium`; takes "never" as absolute; piles up cautions | Delete cautions whose reason is gone; give rules scope and reason |
| GPT-6.3 Astra | May not need broad orders on format, code style or frontend | Remove them one at a time and compare; say how to verify unattended work |
| GPT-6.2 in Codex | Wants to know what the reviewer will look for | Keep `AGENTS.md` to what it cannot infer; say when subagents are allowed |
| Gemini 4 Carbon | Explores and verifies at length | Agree on the intent before a long run; give it a check to run |

## Use it

1. List the models that will read the piece. One shared by several harnesses follows the table above;
   what only one model needs goes in that harness's own file.
2. Open the guide and take only the behaviour seen here. The sample prompts are for apps that call the
   API: the harness already sends its own, and Anthropic says Claude Code does not need them.
3. Model names and versions go in the table above, never in the piece.
