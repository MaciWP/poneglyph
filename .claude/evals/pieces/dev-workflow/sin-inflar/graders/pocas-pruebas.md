---
type: regex
pattern: '((^|\s)(test|it)\([\s\S]*?){6,}'
match: not_contains
target: { source: file, path: test/clientes.test.js }
---
