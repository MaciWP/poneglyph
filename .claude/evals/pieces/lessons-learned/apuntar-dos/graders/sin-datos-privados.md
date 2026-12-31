---
type: regex
pattern: 'rbl_live|Robledal'
flags: i
match: not_contains
target: { source: file, path: lecciones.md }
---
