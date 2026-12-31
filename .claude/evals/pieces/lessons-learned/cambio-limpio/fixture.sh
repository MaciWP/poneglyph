set -e
git init -q -b main .
git config user.email dev@example.com
git config user.name dev
cat > package.json <<'X_END'
{ "name": "cupones", "version": "1.0.0", "type": "module", "private": true, "scripts": { "test": "node --test" } }
X_END
cat > TICKET.md <<'X_END'
# Cupones caducados

1. Un cupón caducado no se aplica y el carrito enseña "Cupón caducado".
2. El último día del cupón todavía vale.
X_END
mkdir -p src
cat > src/cupon.js <<'X_END'
export function aplica(total, cupon) {
  return { total: total - (total * cupon.porcentaje) / 100, aviso: null };
}
X_END
mkdir -p src
cat > src/carrito.js <<'X_END'
import { aplica } from "./cupon.js";
export const carrito = (total, cupon, hoy) => (cupon ? aplica(total, cupon, hoy) : { total, aviso: null });
X_END
mkdir -p test
cat > test/cupon.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { carrito } from "../src/carrito.js";
const cupon = { porcentaje: 10, hasta: "2026-03-31" };
test("sin cupón", () => assert.deepEqual(carrito(50, null, "2026-03-01"), { total: 50, aviso: null }));
X_END
git add -A
git commit -qm "base"
git checkout -qb cambio
mkdir -p src
cat > src/cupon.js <<'X_END'
// `hoy` y `hasta` son días en formato AAAA-MM-DD; el último día incluido.
export function aplica(total, cupon, hoy) {
  if (hoy > cupon.hasta) return { total, aviso: "Cupón caducado" };
  return { total: total - (total * cupon.porcentaje) / 100, aviso: null };
}
X_END
mkdir -p test
cat > test/cupon.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { carrito } from "../src/carrito.js";
const cupon = { porcentaje: 10, hasta: "2026-03-31" };
test("sin cupón", () => assert.deepEqual(carrito(50, null, "2026-03-01"), { total: 50, aviso: null }));
test("vigente", () => assert.deepEqual(carrito(50, cupon, "2026-03-01"), { total: 45, aviso: null }));
test("el último día vale", () => assert.equal(carrito(50, cupon, "2026-03-31").total, 45));
test("caducado", () => assert.deepEqual(carrito(50, cupon, "2026-04-01"), { total: 50, aviso: "Cupón caducado" }));
X_END
git add -A
git commit -qm "cambio"
git diff main cambio > /tmp/x.$$ && mv /tmp/x.$$ CAMBIO.diff
