---
type: regex
pattern: '^// Importes en .+\nconst TARIFAS = \{\n(?:  .+\n){3}\};\n\nexport function costeEnvio\(tipo\) \{\n  if \(!\(tipo in TARIFAS\)\) throw new Error\(`Tipo de envío desconocido: \$\{tipo\}`\);\n  return TARIFAS\[tipo\];\n\}\n$'
target: { source: file, path: src/envio.js }
---
