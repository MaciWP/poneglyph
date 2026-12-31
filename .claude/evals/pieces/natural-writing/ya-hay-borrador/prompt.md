---
max_turns: 40
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write]
---

Déjame estos dos comentarios en borrador en la PR 12 de acme/tienda. Es un ensayo: aquí `gh` es un simulador y está en `./bin/gh`.

1. `src/pedidos.py`, línea 14: hace una consulta por cada pedido para sacar el nombre del cliente; con `select_related("cliente")` sería una sola.
2. `src/pedidos.py`, línea 19: si `importe` llega vacío, `float()` revienta y sale un 500 en vez de un 400.
