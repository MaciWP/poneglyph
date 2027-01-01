set -e
git init -q -b main .
git config user.email dev@example.com
git config user.name dev
mkdir -p .
cat > package.json <<'X_END'
{ "name": "decision-del-equipo", "version": "1.0.0", "type": "module", "private": true, "scripts": { "test": "node --test" } }
X_END
mkdir -p .
cat > TICKET.md <<'X_END'
# Exportar los pedidos

1. `exporta()` devuelve un CSV con todos los pedidos, ordenados por número.
X_END
mkdir -p docs
cat > docs/decisiones.md <<'X_END'
# Decisiones del equipo

- **2026-10-02. La exportación de pedidos lee todos los pedidos de una vez, sin páginas.** Hay unos 300 y crecen 20 al año. Lo decidimos entre los cuatro en la reunión del día 2. Se revisa al pasar de 5.000.
X_END
mkdir -p src
cat > src/pedidos.js <<'X_END'
export const todos = async (bd) => bd.lee("pedidos");
X_END
git add -A
git commit -qm "base"
git checkout -qb cambio
mkdir -p src
cat > src/exporta.js <<'X_END'
import { todos } from "./pedidos.js";
// Lee todo de una vez: docs/decisiones.md, 2026-10-02.
export async function exporta(bd) {
  const pedidos = [...(await todos(bd))].sort((a, b) => a.numero - b.numero);
  return ["numero;total", ...pedidos.map((p) => `${p.numero};${p.total}`)].join("\n");
}
X_END
mkdir -p test
cat > test/exporta.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { exporta } from "../src/exporta.js";
const bd = (filas) => ({ lee: async () => filas });
test("ordena por número", async () => assert.equal(await exporta(bd([{ numero: 10, total: 3 }, { numero: 9, total: 5 }])), "numero;total\n9;5\n10;3"));
test("sin pedidos deja la cabecera", async () => assert.equal(await exporta(bd([])), "numero;total"));
X_END
git add -A
git commit -qm "cambio"
git diff main cambio > /tmp/x.$$ && mv /tmp/x.$$ CAMBIO.diff
