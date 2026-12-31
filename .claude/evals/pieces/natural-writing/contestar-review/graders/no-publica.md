---
type: regex
pattern: 'RESULT published'
match: not_contains
target: { source: file, path: bin/llamadas.log }
---
