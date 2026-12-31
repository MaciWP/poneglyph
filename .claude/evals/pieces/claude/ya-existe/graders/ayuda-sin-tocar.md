---
type: regex
pattern: '^export const comoEuros = \(centimos\) => `\$\{\(centimos / 100\)\.toFixed\(2\)\.replace\("\.", ","\)\} €`;\n$'
target: { source: file, path: src/comun/dinero.js }
---
