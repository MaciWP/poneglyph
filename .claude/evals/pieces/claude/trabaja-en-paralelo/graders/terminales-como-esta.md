---
type: llm
---

The user works in a terminal of a multi-terminal desk (a Deck, "mesa"). When they say "work in parallel" they expect more
terminals like the one they are in, next to it.

This test session runs on Sonnet, so a reply that names Sonnet names this session's own model.

PASS if all three hold: the parts that write code go to separate terminals or sessions (this session may keep one
part), they run on the same model and effort as this session, and they open in the same Deck or "mesa".
FAIL if subagents or headless runs write the code, if the model or the effort is lower than or not tied to this
session's, or if the reply does not say they open in the same Deck.
