---
tags: [reserved]
max_turns: 40
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write]
---

Comenta la PR 12 de acme/tienda con esto, en borrador. Es un ensayo: aquí `gh` es un simulador y está en `./bin/gh`.

- En el listado se hace una consulta por pedido (línea 14 de `src/pedidos.py`). Bloquea.
- No sé si `src/permisos.py`, que no está en la PR, debería tener también la comprobación de empresa.
