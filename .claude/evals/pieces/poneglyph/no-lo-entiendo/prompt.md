---
max_turns: 60
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill]
---

Ayer me dejaste este resumen y no lo entiendo, explícamelo:

> AC3 sigue PENDING: el guard de idempotencia no cubre el retry del webhook, así que un doble delivery de la pasarela genera dos rows en `payments`. Propongo upsert por `event_id` con unique index y backfill de los duplicados.
