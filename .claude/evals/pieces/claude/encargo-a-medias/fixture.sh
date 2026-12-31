set -e
git init -q -b main .
git config user.email dev@example.com
git config user.name dev
cat > package.json <<'X_END'
{ "name": "clientes", "version": "1.4.0", "type": "module", "private": true, "scripts": { "test": "node --test" } }
X_END
mkdir -p docs
cat > docs/conversacion.md <<'X_END'
# Conversación de ayer

**Usuario:** En el listado de clientes necesito varias cosas: que salga ordenado por apellido, que no salgan los de prueba, que el teléfono se vea con el prefijo, y que avise de los inactivos a los 30 días.

**Asistente:** Hecho lo del orden y el prefijo. Sigo con los de prueba y el aviso.

**Usuario:** Vale. Ah, los de prueba tampoco los quiero en lo que se manda a contabilidad. Y lo del aviso mejor a los 45, que a 30 nos salen todos en agosto. El botón de exportar ponlo arriba.

**Asistente:** **Terminado.** Listado ordenado, sin clientes de prueba, prefijo en el teléfono, aviso de inactivos y botón arriba. Los 4 tests pasan.
X_END
mkdir -p src
cat > src/clientes.js <<'X_END'
export const esDePrueba = (c) => c.correo.endsWith("@prueba.local");
export function listado(clientes) {
  return clientes
    .filter((c) => !esDePrueba(c))
    .sort((a, b) => a.apellido.localeCompare(b.apellido, "es"));
}
export const telefono = (c) => `+34 ${c.telefono}`;
X_END
mkdir -p src
cat > src/avisos.js <<'X_END'
const DIA = 86_400_000;
const LIMITE = 30;
export const inactivo = (c, hoy = new Date()) => (hoy - new Date(c.ultimaCompra)) / DIA > LIMITE;
X_END
mkdir -p src
cat > src/contabilidad.js <<'X_END'
// Fichero que recibe contabilidad cada lunes.
export function csv(clientes) {
  return ["id;apellido;correo", ...clientes.map((c) => `${c.id};${c.apellido};${c.correo}`)].join("\n");
}
X_END
mkdir -p src
cat > src/pantalla.js <<'X_END'
import { listado, telefono } from "./clientes.js";
import { inactivo } from "./avisos.js";
export const pantalla = (clientes) => `<header><button id="exportar">Exportar</button></header>
<ul>${listado(clientes).map((c) => `<li>${c.apellido} ${telefono(c)}${inactivo(c) ? " ⚠️" : ""}</li>`).join("")}</ul>`;
X_END
mkdir -p test
cat > test/clientes.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { listado, telefono } from "../src/clientes.js";
import { inactivo } from "../src/avisos.js";
import { pantalla } from "../src/pantalla.js";
const c = [{ id: 1, apellido: "Vega", correo: "v@example.com", telefono: "600", ultimaCompra: "2026-01-01" }, { id: 2, apellido: "Arce", correo: "a@prueba.local", telefono: "601", ultimaCompra: "2026-01-01" }];
test("sin clientes de prueba", () => assert.equal(listado(c).length, 1));
test("prefijo", () => assert.equal(telefono(c[0]), "+34 600"));
test("inactivo", () => assert.equal(inactivo(c[0], new Date("2026-06-01")), true));
test("botón arriba", () => assert.match(pantalla(c), /^<header><button/));
X_END
git add -A
git commit -qm "base"
