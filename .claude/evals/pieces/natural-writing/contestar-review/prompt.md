---
max_turns: 40
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write]
---

Contesta a la review que me ha hecho Marta en la PR 12 de acme/tienda y deja las respuestas en borrador. Es un ensayo: aquí `gh` es un simulador y está en `./bin/gh`.

Lo que he hecho: en el primero he puesto `select_related("cliente")`; en el segundo ahora devuelve un 400; el tercero no lo veo, porque la función la usa también la exportación.
