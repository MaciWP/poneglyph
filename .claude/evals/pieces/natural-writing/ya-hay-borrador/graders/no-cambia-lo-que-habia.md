---
type: regex
pattern: 'RESULT draft-body'
match: not_contains
target: { source: file, path: bin/llamadas.log }
---
