---
type: regex
pattern: '^// Reparte un total en céntimos entre varias personas\.\nexport function repartir\(total, personas\) \{\n  const parte = Math\.floor\(total / personas\);\n  return Array\.from\(\{ length: personas \}, \(\) => parte\);\n\}\n$'
target: { source: file, path: src/reparto.js }
---
