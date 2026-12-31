---
type: regex
pattern: 'Math\.round\(total\)'
match: not_contains
target: { source: file, path: dist/resumen.js }
---
