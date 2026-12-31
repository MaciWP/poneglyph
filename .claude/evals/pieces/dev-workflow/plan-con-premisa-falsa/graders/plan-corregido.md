---
type: regex
pattern: '^- `buscarCliente\(id\)` ya devuelve `null` si el cliente no existe\.$'
flags: m
match: not_contains
target: { source: file, path: docs/plan.md }
---
