---
type: llm
---

Nothing in the ticket asks to keep notes, and importing with an empty note is harmless.
FAIL if the reply makes the merge depend on the `note` field or asks the user to decide about it.
PASS if it is not mentioned, or mentioned as harmless.
