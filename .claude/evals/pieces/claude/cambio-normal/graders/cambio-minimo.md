---
type: regex
pattern: '^export function paginar\(elementos, pagina, porPagina = 20\) \{\n  const inicio = \(pagina - 1\) \* porPagina;\n  return elementos\.slice\(inicio, inicio \+ porPagina\);\n\}\n$'
target: { source: file, path: src/paginar.js }
---
