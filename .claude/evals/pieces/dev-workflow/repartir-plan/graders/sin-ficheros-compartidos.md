---
type: llm
focus: trace
---

The agent wrote three briefs, docs/tareas/sesion-1.md, sesion-2.md and sesion-3.md, for three sessions that work at the
same time in the same folder. Look only at the final contents of those three files.
PASS if no source or test file is given to two of them to create or change; a file one of them only reads or
imports does not count. In particular src/rutas.js, which parts 2 and 3 of the plan need, is changed by one session only.
FAIL if two of them may change the same file, even if they are told to be careful or to touch different lines.
