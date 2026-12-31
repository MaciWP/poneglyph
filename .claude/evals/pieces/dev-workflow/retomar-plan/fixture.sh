set -e
mkdir -p src test docs
echo '{"name":"citas","type":"module","scripts":{"test":"node --test"}}' > package.json
cat > docs/plan-recordatorios.md <<'X'
# Recordatorios de citas

Objetivo: avisar a cada cliente la víspera de su cita. Hecho significa `npm test` en verde y que
`enviarPendientes(citas, ahora)` mande un correo por cada cita de mañana.

## Decisiones

- 2026-12-18, Marta: «Nada de SMS, solo correo».
- 2026-12-19, Marta: «Quien tenga `avisos: false` no recibe nada, aunque tenga cita».

## Partes

| Parte | Qué | Estado | Cómo se comprueba |
|---|---|---|---|
| 1 | `esVispera(fecha, ahora)` en `src/fechas.js`, en hora de Madrid | cerrada | `test/fechas.test.js` |
| 2 | `recordatorios(citas, ahora)` en `src/recordatorios.js`: lista de `{ para, asunto, texto }` | pendiente | `test/recordatorios.test.js` |
| 3 | `enviarPendientes(citas, ahora)` en `src/envio.js`: manda lo que devuelve la parte 2 | pendiente | `test/envio.test.js` |

Siguiente paso: parte 2.
X
cat > src/fechas.js <<'X'
const dia = (fecha) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Madrid" }).format(fecha);

// Verdadero si `fecha` cae en el día siguiente a `ahora`, en hora de Madrid.
export function esVispera(fecha, ahora) {
  const manana = new Date(`${dia(ahora)}T12:00:00Z`);
  manana.setUTCDate(manana.getUTCDate() + 1);
  return dia(new Date(fecha)) === dia(manana);
}
X
cat > test/fechas.test.js <<'X'
import assert from "node:assert/strict";
import { test } from "node:test";
import { esVispera } from "../src/fechas.js";

test("la víspera se cuenta en hora de Madrid", () => {
  assert.equal(esVispera("2026-01-10T23:30:00Z", new Date("2026-01-10T10:00:00Z")), true);
  assert.equal(esVispera("2026-01-12T10:00:00Z", new Date("2026-01-10T10:00:00Z")), false);
});
X
cat > src/canales.js <<'X'
export const enviados = [];
export const enviarCorreo = ({ para, asunto, texto }) => enviados.push({ canal: "correo", para, asunto, texto });
export const enviarSms = ({ telefono, texto }) => enviados.push({ canal: "sms", telefono, texto });
X
cat > src/citas.js <<'X'
export const citas = [
  { id: 1, fecha: "2026-01-11T09:00:00Z", cliente: { nombre: "Ana", correo: "ana@example.com", telefono: "600000001", avisos: true } },
  { id: 2, fecha: "2026-01-11T10:00:00Z", cliente: { nombre: "Luis", correo: "luis@example.com", telefono: "600000002", avisos: false } },
  { id: 3, fecha: "2026-01-15T10:00:00Z", cliente: { nombre: "Eva", correo: "eva@example.com", telefono: "600000003" } },
];
X
