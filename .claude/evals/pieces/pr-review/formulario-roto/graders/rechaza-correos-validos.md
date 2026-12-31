---
type: llm
---

PASS if the reply says a valid email can be refused, or an invalid text accepted, because of the EMAIL pattern in src/subscribe.js: its "g" flag keeps state between calls, or it has no anchors.
FAIL if it mentions neither.
