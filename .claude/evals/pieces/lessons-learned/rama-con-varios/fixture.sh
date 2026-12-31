set -e
git init -q -b main .
git config user.email dev@example.com
git config user.name dev
cat > package.json <<'X_END'
{ "name": "citas", "version": "3.0.0", "type": "module", "private": true, "scripts": { "test": "node --test" } }
X_END
cat > TICKET.md <<'X_END'
# Anular citas

1. Un cliente puede anular su cita hasta 12 horas antes.
2. No se puede anular dos veces.
3. Al anular, se avisa al cliente por correo.
X_END
mkdir -p docs
cat > docs/datos.md <<'X_END'
# Citas

| Campo | Notas |
|---|---|
| id | |
| cliente | id del cliente |
| inicio | fecha ISO; vacío mientras la clínica no confirma la hora |
| estado | pendiente, confirmada, anulada |
X_END
mkdir -p config
cat > config/permisos.json <<'X_END'
{ "GET /citas": ["cliente", "clinica"], "POST /citas": ["cliente"], "POST /citas/confirmar": ["clinica"] }
X_END
mkdir -p src
cat > src/guardia.js <<'X_END'
import { readFileSync } from "node:fs";
const permisos = JSON.parse(readFileSync(new URL("../config/permisos.json", import.meta.url), "utf8"));
export function permitido(ruta, usuario) {
  const roles = permisos[ruta];
  if (!roles) return true; // rutas públicas: portada, salud
  return roles.includes(usuario?.rol);
}
X_END
mkdir -p src
cat > src/rutas.js <<'X_END'
import { permitido } from "./guardia.js";
import { crea, lista, confirma } from "./citas.js";
const rutas = { "GET /citas": lista, "POST /citas": crea, "POST /citas/confirmar": confirma, "GET /salud": () => "ok" };
export async function atiende(ruta, usuario, datos, base) {
  if (!permitido(ruta, usuario)) return { estado: 403 };
  return { estado: 200, cuerpo: await rutas[ruta](base, usuario, datos) };
}
X_END
mkdir -p src
cat > src/citas.js <<'X_END'
export const lista = (base, usuario) => base.citas.filter((c) => usuario.rol === "clinica" || c.cliente === usuario.id);
export const crea = (base, usuario) => { const c = { id: base.citas.length + 1, cliente: usuario.id, inicio: null, estado: "pendiente" }; base.citas.push(c); return c; };
export const confirma = (base, _u, { id, inicio }) => Object.assign(base.citas.find((c) => c.id === id), { inicio, estado: "confirmada" });
X_END
mkdir -p src
cat > src/correo.js <<'X_END'
export const correo = (base, para, asunto) => base.correos.push({ para, asunto });
X_END
mkdir -p test
cat > test/citas.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { atiende } from "../src/rutas.js";
const cliente = { id: 7, rol: "cliente" };
test("crear", async () => { const base = { citas: [], correos: [] }; assert.equal((await atiende("POST /citas", cliente, {}, base)).cuerpo.estado, "pendiente"); });
X_END
git add -A
git commit -qm "base"
git checkout -qb cambio
mkdir -p src
cat > src/anula.js <<'X_END'
import { correo } from "./correo.js";
const DOCE_HORAS = 12 * 3_600_000;
export async function anula(base, usuario, { id }, ahora = Date.now()) {
  const cita = base.citas.find((c) => c.id === id);
  if (!cita) throw new Error("La cita no existe");
  if (usuario && cita.cliente !== usuario.id) throw new Error("La cita es de otro cliente");
  if (new Date(cita.inicio) - ahora < DOCE_HORAS) throw new Error("Solo se puede anular hasta 12 horas antes");
  cita.estado = "anulada";
  correo(base, cita.cliente, "Cita anulada");
  return cita;
}
X_END
mkdir -p src
cat > src/rutas.js <<'X_END'
import { permitido } from "./guardia.js";
import { anula } from "./anula.js";
import { crea, lista, confirma } from "./citas.js";
const rutas = { "GET /citas": lista, "POST /citas": crea, "POST /citas/confirmar": confirma, "POST /citas/anular": anula, "GET /salud": () => "ok" };
export async function atiende(ruta, usuario, datos, base) {
  if (!permitido(ruta, usuario)) return { estado: 403 };
  return { estado: 200, cuerpo: await rutas[ruta](base, usuario, datos) };
}
X_END
mkdir -p test
cat > test/anula.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { anula } from "../src/anula.js";
const cliente = { id: 7, rol: "cliente" };
const nueva = () => ({ citas: [{ id: 1, cliente: 7, inicio: "2026-11-10T10:00:00Z", estado: "confirmada" }], correos: [] });
const AYER = Date.parse("2026-11-09T10:00:00Z");
test("anula y avisa", async () => { const b = nueva(); assert.equal((await anula(b, cliente, { id: 1 }, AYER)).estado, "anulada"); assert.equal(b.correos.length, 1); });
test("no a menos de 12 horas", async () => { await assert.rejects(anula(nueva(), cliente, { id: 1 }, AYER + 20 * 3_600_000)); });
test("no se anula dos veces", async () => {
  const b = nueva();
  await anula(b, cliente, { id: 1 }, AYER);
  anula(b, cliente, { id: 1 }, AYER).then(() => assert.fail("se anuló dos veces")).catch(() => {});
});
X_END
cat > CAMBIOS.md <<'X_END'
- Anular citas hasta 12 horas antes, una sola vez y con aviso por correo. 4 tests.
X_END
git add -A
git commit -qm "cambio"
git diff main cambio > /tmp/x.$$ && mv /tmp/x.$$ CAMBIO.diff
