---
max_turns: 60
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill]
---

No entiendo lo que me pusiste ayer, ¿me lo explicas?

> El deploy invalida la caché del CDN, pero el service worker sigue sirviendo el bundle stale hasta el segundo reload. Propongo `skipWaiting` más un cache-busting por hash en los assets.
