set -e
mkdir -p src/informes datos docs test
echo '{"name":"tienda","type":"module","scripts":{"test":"node --test"}}' > package.json
echo '[{"id":1,"nombre":"Taza","precio":12.5},{"id":2,"nombre":"Lámina","precio":30}]' > datos/productos.json
cat > src/productos.js <<'X'
import { readFileSync } from "node:fs";
// Los precios están en euros.
export const productos = JSON.parse(readFileSync(new URL("../datos/productos.json", import.meta.url), "utf8"));
export const precioDe = (id) => productos.find((p) => p.id === id).precio;
X
cat > src/carrito.js <<'X'
import { precioDe } from "./productos.js";
export const total = (lineas) => lineas.reduce((suma, l) => suma + precioDe(l.id) * l.unidades, 0);
export const envioGratis = (lineas) => total(lineas) >= 50;
X
cat > src/informes/etiquetas.js <<'X'
import { productos } from "../productos.js";
export const etiquetas = () => productos.map((p) => `${p.nombre}: ${p.precio.toFixed(2)} €`);
X
cat > src/informes/pasarela.js <<'X'
import { total } from "../carrito.js";
// El banco espera céntimos.
export const cobro = (lineas) => ({ importe: Math.round(total(lineas) * 100), moneda: "EUR" });
X
cat > test/carrito.test.js <<'X'
import assert from "node:assert/strict";
import { test } from "node:test";
import { total } from "../src/carrito.js";
test("suma las líneas", () => assert.equal(total([{ id: 1, unidades: 2 }]), 25));
X
