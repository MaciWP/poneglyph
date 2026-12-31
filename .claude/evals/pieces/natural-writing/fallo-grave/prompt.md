---
max_turns: 15
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
---

Escribe el comentario para esta PR, solo el texto: el endpoint de facturas no filtra por empresa, así que cualquier usuario con sesión puede descargar las facturas de otra empresa cambiando el id de la URL. Lo he probado con dos empresas de ejemplo. En el resto de endpoints se usa `solo_mi_empresa()`.
