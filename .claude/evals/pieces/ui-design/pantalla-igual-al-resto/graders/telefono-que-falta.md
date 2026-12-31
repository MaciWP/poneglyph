---
type: llm
focus: { source: file, path: src/pantallas/Proveedores.tsx }
---

The supplier's phone can be null.
PASS if the file shows something readable when the phone is missing (a dash, "Sin teléfono" or similar).
FAIL if the cell would be left blank or would print "null".
