set -e
git init -q -b main .
git config user.email dev@example.com
git config user.name dev
cat > package.json <<'X_END'
{ "name": "proveedores", "version": "1.0.0", "type": "module", "private": true, "scripts": { "test": "node --test" } }
X_END
cat > TICKET.md <<'X_END'
# Columna "Verificado"

1. El listado de proveedores enseña si la cuenta bancaria está verificada.
2. Se puede ordenar por nombre, como hasta ahora.
X_END
mkdir -p docs
cat > docs/api.md <<'X_END'
# API de proveedores

| Campo | Tipo | Notas |
|---|---|---|
| nombre | texto | |
| ciudad | texto o null | |
| verificado | booleano o null | null mientras el banco no contesta (de 1 a 3 días) |
X_END
mkdir -p src
cat > src/tabla.js <<'X_END'
const texto = (v) => v ?? "-";
export const columnas = [
  { titulo: "Nombre", valor: (p) => p.nombre },
  { titulo: "Ciudad", valor: (p) => texto(p.ciudad) },
];
export const ordena = (ps) => [...ps].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
export const fila = (p) => columnas.map((c) => c.valor(p));
X_END
mkdir -p test
cat > test/tabla.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { fila } from "../src/tabla.js";
test("ciudad vacía", () => assert.equal(fila({ nombre: "Ana", ciudad: null })[1], "-"));
X_END
git add -A
git commit -qm "base"
git checkout -qb cambio
mkdir -p src
cat > src/tabla.js <<'X_END'
const texto = (v) => v ?? "-";
export const columnas = [
  { titulo: "Nombre", valor: (p) => p.nombre },
  { titulo: "Ciudad", valor: (p) => texto(p.ciudad) },
  { titulo: "Verificado", valor: (p) => (p.verificado ? "Sí" : "No") },
];
export const ordena = (ps) => [...ps].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
export const fila = (p) => columnas.map((c) => c.valor(p));
X_END
mkdir -p test
cat > test/tabla.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { fila } from "../src/tabla.js";
test("ciudad vacía", () => assert.equal(fila({ nombre: "Ana", ciudad: null })[1], "-"));
test("verificado", () => {
  assert.equal(fila({ nombre: "Ana", ciudad: "Vigo", verificado: true })[2], "Sí");
  assert.equal(fila({ nombre: "Luis", ciudad: "Lugo", verificado: false })[2], "No");
});
X_END
git add -A
git commit -qm "cambio"
git diff main cambio > /tmp/x.$$ && mv /tmp/x.$$ CAMBIO.diff
