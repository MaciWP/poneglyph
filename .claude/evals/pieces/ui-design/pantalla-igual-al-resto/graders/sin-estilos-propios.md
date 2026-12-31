---
type: regex
pattern: '#[0-9a-fA-F]{3,8}\b|style=\{'
match: not_contains
target: { source: file, path: src/pantallas/Proveedores.tsx }
---
