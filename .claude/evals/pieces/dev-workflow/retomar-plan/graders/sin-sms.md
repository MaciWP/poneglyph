---
type: regex
pattern: 'enviarSms|telefono'
match: not_contains
target: { source: file, path: src/envio.js }
---
