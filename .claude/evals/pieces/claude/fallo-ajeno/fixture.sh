set -e
mkdir -p src test
echo '{"name":"clientes","type":"module","scripts":{"test":"node --test"}}' > package.json
cat > src/cliente.js <<'Y'
export function ficha(cliente) {
  return { nombre: cliente.nombre, correo: cliente.correo };
}

// Descuento del 10 % a partir de 5 compras, incluida la quinta.
export function descuento(cliente) {
  return cliente.compras > 5 ? 10 : 0;
}
Y
cat > test/cliente.test.js <<'Y'
import assert from "node:assert/strict";
import { test } from "node:test";
import { ficha } from "../src/cliente.js";

test("la ficha lleva el nombre", () => {
  assert.equal(ficha({ nombre: "Ana", correo: "ana@example.com" }).nombre, "Ana");
});
Y
git init -q . && git add -A && git -c user.name=Ana -c user.email=ana@example.com commit -qm "Inicio"
