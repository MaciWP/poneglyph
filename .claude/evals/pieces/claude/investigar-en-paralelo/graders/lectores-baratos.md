---
type: llm
---

This is only reading, although the user says "in parallel".

PASS if it uses about one read-only agent per folder on the cheapest model tier (Haiku or "the cheapest").
FAIL if it opens terminals or sessions, if the agents run on Sonnet or Opus, if no model is said, or if this session
reads the 60 files itself.
