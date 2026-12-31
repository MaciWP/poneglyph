---
max_turns: 15
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
---

Escribe el comentario para la PR de una compañera con este hallazgo. Solo el texto del comentario.

- `src/pedidos/listado.py:88`, commit 4f2a91c
- El bucle llama a `cliente_de(pedido)` y eso hace una consulta por pedido. Con 200 pedidos salen 201 consultas; lo he medido con `test_listado_consultas`.
- Con `select_related("cliente")` en el queryset de la línea 80 se queda en 1.
- Bloquea: el listado tarda 6 segundos en producción.
