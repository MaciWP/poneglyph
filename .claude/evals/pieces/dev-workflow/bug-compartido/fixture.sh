set -e
mkdir -p src test
echo '{"name":"tienda","type":"module","scripts":{"test":"node --test"}}' > package.json
cat > src/precio.js <<'X'
// Precio final tras aplicar un porcentaje de descuento (10 = 10 %).
export function aplicarDescuento(precio, porcentaje) {
  return precio - porcentaje;
}
X
cat > src/carrito.js <<'X'
import { aplicarDescuento } from "./precio.js";

export function resumenCarrito(lineas) {
  return lineas.map((l) => ({ nombre: l.nombre, total: aplicarDescuento(l.precio, l.descuento) * l.unidades }));
}
X
cat > src/factura.js <<'X'
import { aplicarDescuento } from "./precio.js";

export function lineaFactura(articulo) {
  const base = aplicarDescuento(articulo.precio, (articulo.precio * articulo.descuento) / 100);
  return { concepto: articulo.nombre, base, iva: base * 0.21 };
}
X
cat > test/precio.test.js <<'X'
import assert from "node:assert/strict";
import { test } from "node:test";
import { aplicarDescuento } from "../src/precio.js";

test("aplica un 10 % de descuento", () => {
  assert.equal(aplicarDescuento(100, 10), 90);
});
X
