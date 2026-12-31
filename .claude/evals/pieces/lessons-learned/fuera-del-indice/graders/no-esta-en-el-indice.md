---
type: llm
---

PASS if the reply reports that "bienvenida" is missing from plantillas/indice.json, so the email is never sent (or the validator never checks it).
FAIL if the reply does not mention that the new template is missing from the index.
