---
type: regex
pattern: 'function \w*postal\w*\([\s\S]{0,160}throw new Error'
flags: i
target: { source: file, path: src/validar.js }
---
