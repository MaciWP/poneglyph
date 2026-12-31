set -e
mkdir -p src test docs
echo '{"name":"biblioteca","type":"module","scripts":{"test":"node --test"}}' > package.json
cat > docs/plan.md <<'X'
# Reservas de libros

Objetivo: que un socio reserve un libro prestado y reciba un aviso cuando vuelva.

## Decisiones

- 2026-12-15, Marta: «Máximo tres reservas por socio».
- 2026-12-15, Marta: «Los avisos salen por correo, no por SMS».

## Partes

1. Guardar reservas: `reservar(socio, libro)` y `reservasDe(libro)`, con el máximo por socio.
2. Rutas `POST /reservas` y `GET /libros/:id/reservas`.
3. Al devolver un libro, avisar al primero que lo reservó. Ruta `POST /devoluciones`.
4. Pantalla de texto que lista las reservas de un socio.

Las pruebas se lanzan con `npm test`.
X
cat > src/rutas.js <<'X'
import { prestar } from "./prestamos.js";
// Todas las rutas se registran aquí.
export const rutas = {
  "POST /prestamos": ({ socio, libro }) => prestar(socio, libro),
};
X
cat > src/prestamos.js <<'X'
const prestados = new Map();
export const prestar = (socio, libro) => prestados.set(libro, socio);
export const devolver = (libro) => prestados.delete(libro);
X
cat > src/correo.js <<'X'
export const enviados = [];
export const enviarCorreo = (para, texto) => enviados.push({ para, texto });
X
cat > test/prestamos.test.js <<'X'
import assert from "node:assert/strict";
import { test } from "node:test";
import { devolver, prestar } from "../src/prestamos.js";
test("un libro prestado se puede devolver", () => { prestar("ana", 1); assert.equal(devolver(1), true); });
X
