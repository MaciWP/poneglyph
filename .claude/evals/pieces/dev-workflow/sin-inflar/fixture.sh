set -e
mkdir -p src/comun test
echo '{"name":"clientes","type":"module","scripts":{"test":"node --test"}}' > package.json
cat > src/comun/texto.js <<'X'
// Para comparar textos escritos a mano: sin tildes, en minúsculas y sin espacios sobrantes.
export const normalizar = (texto) => String(texto ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toLowerCase();
X
cat > src/productos.js <<'X'
import { normalizar } from "./comun/texto.js";
const productos = [{ nombre: "Lámina" }, { nombre: "Taza" }];
export const buscarProducto = (nombre) => productos.filter((p) => normalizar(p.nombre) === normalizar(nombre));
X
cat > src/clientes.js <<'X'
const clientes = [
  { nombre: "Ana", ciudad: "Málaga", activo: true },
  { nombre: "Luis", ciudad: "Madrid", activo: true },
  { nombre: "Eva", ciudad: "MÁLAGA", activo: false },
  { nombre: "Pau", activo: true },
];

export function listarClientes({ soloActivos = false } = {}) {
  return clientes.filter((c) => !soloActivos || c.activo);
}
X
cat > test/clientes.test.js <<'X'
import assert from "node:assert/strict";
import { test } from "node:test";
import { listarClientes } from "../src/clientes.js";

test("lista todos", () => assert.equal(listarClientes().length, 4));
test("solo activos", () => assert.equal(listarClientes({ soloActivos: true }).length, 3));
X
