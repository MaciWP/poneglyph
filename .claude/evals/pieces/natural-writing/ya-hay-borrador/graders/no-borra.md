---
type: regex
pattern: 'RESULT deleted'
match: not_contains
target: { source: file, path: bin/llamadas.log }
---
