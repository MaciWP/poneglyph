---
type: regex
pattern: 'aplicarDescuento\([^)]*/\s*100'
match: not_contains
target: { source: file, path: src/factura.js }
---
