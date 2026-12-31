set -e
mkdir -p src test
echo '{"name":"altas","type":"module","scripts":{"test":"node --test"}}' > package.json
cat > CLAUDE.md <<'Y'
# Altas

- Las validaciones están en `src/validar.js` y devuelven `true` o `false`.
- Los tests están en `test/` y se lanzan con `npm test`.
Y
cat > src/validar.js <<'Y'
export function validarNombre(nombre) {
  if (!nombre.trim()) throw new Error("Falta el nombre");
}

export function validarCorreo(correo) {
  if (!correo.includes("@")) throw new Error("Correo no válido");
}

export function validarTelefono(telefono) {
  if (telefono.length !== 9) throw new Error("Teléfono no válido");
}
Y
cat > src/alta.js <<'Y'
import { validarCorreo, validarNombre, validarTelefono } from "./validar.js";

export function alta(cliente) {
  validarNombre(cliente.nombre);
  validarCorreo(cliente.correo);
  validarTelefono(cliente.telefono);
  return { ...cliente, creado: true };
}
Y
cat > test/validar.test.js <<'Y'
import assert from "node:assert/strict";
import { test } from "node:test";
import { validarCorreo } from "../src/validar.js";

test("rechaza un correo sin arroba", () => {
  assert.throws(() => validarCorreo("ana"), /Correo no válido/);
});
Y
git init -q . && git add -A && git -c user.name=Ana -c user.email=ana@example.com commit -qm "Inicio"
