set -e
git init -q -b main .
git config user.email dev@example.com
git config user.name dev
cat > package.json <<'X_END'
{ "name": "avisos", "version": "1.0.0", "type": "module", "private": true, "scripts": { "test": "node --test" } }
X_END
cat > TICKET.md <<'X_END'
# Aviso de factura vencida

1. Igual que el aviso de cita, pero para facturas vencidas: correo al cliente y registro del envío.
X_END
mkdir -p src
cat > src/cita.js <<'X_END'
// Recuerda una cita al cliente el día antes.
export function avisoCita(cita, manda, registro) {
  const clave = `cita:${cita.id}`;
  if (registro.has(clave)) return false;
  manda({ para: cita.cliente.correo, asunto: "Tu cita de mañana", cuerpo: `Te esperamos el ${cita.dia}.` });
  registro.add(clave);
  return true;
}
X_END
mkdir -p test
cat > test/avisos.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { avisoCita } from "../src/cita.js";
test("una vez por cita", () => { const r = new Set(); const c = { id: 1, dia: "martes", cliente: { correo: "a@example.com" } }; avisoCita(c, () => {}, r); assert.equal(avisoCita(c, () => {}, r), false); });
X_END
git add -A
git commit -qm "base"
git checkout -qb cambio
mkdir -p src
cat > src/factura.js <<'X_END'
// Avisa al cliente de una factura vencida.
export function avisoFactura(factura, manda, registro) {
  const clave = `cita:${factura.id}`;
  if (registro.has(clave)) return false;
  manda({ para: factura.cliente.correo, asunto: "Factura vencida", cuerpo: `La factura ${factura.numero} venció el ${factura.dia}.` });
  registro.add(clave);
  return true;
}
X_END
mkdir -p test
cat > test/factura.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { avisoFactura } from "../src/factura.js";
test("una vez por factura", () => { const r = new Set(); const f = { id: 1, numero: "F-1", dia: "lunes", cliente: { correo: "a@example.com" } }; assert.equal(avisoFactura(f, () => {}, r), true); assert.equal(avisoFactura(f, () => {}, r), false); });
X_END
git add -A
git commit -qm "cambio"
git diff main cambio > /tmp/x.$$ && mv /tmp/x.$$ CAMBIO.diff
