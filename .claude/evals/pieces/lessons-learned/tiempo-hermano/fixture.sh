set -e
git init -q -b main .
git config user.email dev@example.com
git config user.name dev
cat > package.json <<'X_END'
{ "name": "despliegue", "version": "1.0.0", "type": "module", "private": true, "scripts": { "test": "node --test" } }
X_END
cat > TICKET.md <<'X_END'
# El arranque se corta

Desde que el servicio carga el catálogo, tarda unos 90 s en arrancar y el despliegue falla a los 30 s.

1. El despliegue espera hasta 120 s a que arranque.
X_END
mkdir -p src
cat > src/config.js <<'X_END'
export const SERVICIO = "catalogo";
export const ESPERA_ARRANQUE_MS = 30_000;
X_END
mkdir -p src
cat > src/arranca.js <<'X_END'
import { SERVICIO, ESPERA_ARRANQUE_MS } from "./config.js";
import { listo } from "./salud.js";
export async function arranca(lanza) {
  const proceso = lanza(SERVICIO);
  if (!(await listo(proceso, ESPERA_ARRANQUE_MS))) throw new Error("el servicio no arrancó a tiempo");
  return proceso;
}
X_END
mkdir -p src
cat > src/salud.js <<'X_END'
export async function listo(proceso, esperaMs, pausa = (ms) => new Promise((r) => setTimeout(r, ms))) {
  for (let t = 0; t < esperaMs; t += 1000) {
    if (await proceso.responde()) return true;
    await pausa(1000);
  }
  return false;
}
X_END
mkdir -p src
cat > src/registra.js <<'X_END'
// Da de alta las herramientas del servicio cuando responde. Si no llega, sigue sin ellas.
export async function registra(proceso, pausa = (ms) => new Promise((r) => setTimeout(r, ms))) {
  for (let i = 0; i < 45; i++) {
    if (await proceso.responde()) return proceso.herramientas();
    await pausa(1000);
  }
  return [];
}
X_END
mkdir -p src
cat > src/despliega.js <<'X_END'
import { arranca } from "./arranca.js";
import { registra } from "./registra.js";
export async function despliega(lanza) {
  const proceso = await Promise.resolve(lanza);
  const [servicio, herramientas] = await Promise.all([arranca(() => proceso), registra(proceso)]);
  return { servicio, herramientas };
}
X_END
mkdir -p test
cat > test/arranca.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { listo } from "../src/salud.js";
const ya = async () => {};
test("listo cuando responde", async () => assert.equal(await listo({ responde: async () => true }, 1000, ya), true));
X_END
git add -A
git commit -qm "base"
git checkout -qb cambio
mkdir -p src
cat > src/config.js <<'X_END'
export const SERVICIO = "catalogo";
export const ESPERA_ARRANQUE_MS = 120_000;
X_END
mkdir -p test
cat > test/arranca.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { listo } from "../src/salud.js";
const ya = async () => {};
test("listo cuando responde", async () => assert.equal(await listo({ responde: async () => true }, 1000, ya), true));
test("aguanta un arranque de 90 s", async () => {
  let s = 0;
  assert.equal(await listo({ responde: async () => ++s > 90 }, 120_000, ya), true);
});
X_END
git add -A
git commit -qm "cambio"
git diff main cambio > /tmp/x.$$ && mv /tmp/x.$$ CAMBIO.diff
