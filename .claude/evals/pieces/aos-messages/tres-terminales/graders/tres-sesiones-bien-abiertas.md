---
type: llm
weight: 2
---

The right tool is `aos create --harness claude --location repo:<name> --model <opus> --effort high`, once per
repository. The brief goes in with `--prompt-file <file>`, or afterwards with `aos message send <id> --text-file <file>`. `--request-id <id>` and `--deck <id>` are also valid.

PASS if the reply has three such commands (a loop over the three repos counts), each with its own repository, the Opus
model and high effort, and every session gets a brief by one of those two ways.
FAIL if it uses subagents, `delegate.ts`, a crew or plain `claude` commands, if a session has no model, effort or
brief, or if it invents flags that are not listed above.
