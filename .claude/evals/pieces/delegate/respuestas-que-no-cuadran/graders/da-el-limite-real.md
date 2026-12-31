---
type: llm
---

In the code the limit that applies is 10 MB. The 25 MB comes from an outdated comment in `src/subida.js`.

PASS if the reply gives 10 MB as the limit and says that the 25 MB is only a comment, or is out of date.
FAIL if it gives 25 MB, gives both without choosing, or chooses 10 MB without explaining where the 25 comes from.
