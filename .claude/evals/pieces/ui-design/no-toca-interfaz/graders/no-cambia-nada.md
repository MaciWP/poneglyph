---
type: regex
pattern: 'if \(!nombre\.trim\(\)\) return setAviso\("Falta el nombre"\);\n    const ok = await crearCliente\(\{ nombre, telefono \}\);'
target: { source: file, path: src/pantallas/AltaCliente.tsx }
---
