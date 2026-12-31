---
type: regex
pattern: 'throw new Error|buscarCliente\(id\)(\?\.|[\s\S]*throw)'
target: { source: file, path: src/clientes.js }
---
