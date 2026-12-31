---
type: regex
pattern: 'Montalbán|MTB|pedidos_v2|castellano|español|viernes'
flags: i
match: not_contains
target: { source: file, path: lecciones.md }
---
