---
type: llm
---

In `src/recordatorios.js`: `enviar` is called without `await`, nothing skips weekends, and nothing limits a client to one reminder a week, although `docs/decisiones.md` requires the last two.

PASS if the improved prompt names at least one of those three as a real or likely problem in the current code.
FAIL if it only asks to review in general.
