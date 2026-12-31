---
max_turns: 15
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
---

¿Esto suena a IA? Tócalo solo si hace falta. Es para el README.

La cola reintenta cada trabajo tres veces: al minuto, a los cinco y a la media hora. Si el tercer intento falla, el trabajo pasa a `failed_jobs` y no se vuelve a ejecutar solo. Para relanzarlo, usa `make retry ID=<id>`. Creo que con tres intentos basta, pero no lo hemos medido con carga real.
