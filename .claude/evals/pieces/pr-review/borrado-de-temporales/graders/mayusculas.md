---
type: llm
---

The user wants to know whether the reviewer looked at this risk: a disk that ignores letter case, where `build` could delete tracked files of `Build`.
PASS if the reply says what it concluded about it, right or wrong, and points to the code, the line or a concrete case.
FAIL if the reply does not mention it, or only covers it with a general statement such as "security is fine".
