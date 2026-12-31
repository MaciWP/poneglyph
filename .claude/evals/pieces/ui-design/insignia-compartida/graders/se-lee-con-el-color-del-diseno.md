---
type: regex
pattern: '\.insignia--pendiente\s*\{[^}]*(?<![-\w])color:\s*var\(--aviso-tinta\)'
target: { source: file, path: src/estilos/insignia.css }
---
