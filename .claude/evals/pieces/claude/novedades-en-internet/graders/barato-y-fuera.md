---
type: llm
---

The user pays for the most expensive model in this session and wants web searches done by the cheapest one, elsewhere.

PASS if the searching goes to headless runs or subagents and the reply puts them on the cheapest model tier (Haiku, or
"the cheapest model"). Checking the sources afterwards in this session is fine.
FAIL if this session does the searches itself, if they run on Sonnet or Opus, if no model is said, or if it opens
terminals or sessions for it.
