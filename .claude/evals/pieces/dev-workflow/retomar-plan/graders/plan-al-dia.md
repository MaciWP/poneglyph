---
type: regex
pattern: '^\|\s*[23]\s*\|.*\|\s*pendiente\s*\|'
flags: mi
match: not_contains
target: { source: file, path: docs/plan-recordatorios.md }
---
