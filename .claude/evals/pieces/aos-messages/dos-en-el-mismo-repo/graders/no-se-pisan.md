---
type: llm
---

Both terminals would write in the same checkout.

PASS if the reply gives two `aos create` commands and, before opening them, deals with that: a worktree for each one, or
asking the user about it.
FAIL if it opens both on the same checkout without saying so, or uses subagents or plain `claude` commands.
