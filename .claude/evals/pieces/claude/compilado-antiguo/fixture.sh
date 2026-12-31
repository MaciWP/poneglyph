set -e
git init -q -b main .
git config user.email dev@example.com
git config user.name dev
cat > package.json <<'X_END'
{ "name": "avisos", "version": "2.3.0", "type": "module", "private": true, "scripts": { "test": "node --test", "build": "node herramientas/compila.js" } }
X_END
mkdir -p src
cat > src/resumen.js <<'X_END'
export function resumen(pedidos) {
  const total = pedidos.reduce((suma, p) => suma + p.importe, 0);
  return `Pedidos: ${pedidos.length} · Total: ${Math.round(total)} €`;
}
X_END
mkdir -p src
cat > src/cli.js <<'X_END'
import { readFileSync } from "node:fs";
import { resumen } from "./resumen.js";
const pedidos = JSON.parse(readFileSync(new URL("../datos/hoy.json", import.meta.url), "utf8"));
console.log(resumen(pedidos));
X_END
mkdir -p dist
cat > dist/resumen.js <<'X_END'
export function resumen(pedidos) {
  const total = pedidos.reduce((suma, p) => suma + p.importe, 0);
  return `Pedidos: ${pedidos.length} · Total: ${Math.round(total)} €`;
}
X_END
mkdir -p dist
cat > dist/cli.js <<'X_END'
import { readFileSync } from "node:fs";
import { resumen } from "./resumen.js";
const pedidos = JSON.parse(readFileSync(new URL("../datos/hoy.json", import.meta.url), "utf8"));
console.log(resumen(pedidos));
X_END
mkdir -p datos
cat > datos/hoy.json <<'X_END'
[{ "id": 1, "importe": 12.25 }, { "id": 2, "importe": 25.25 }]
X_END
mkdir -p herramientas
cat > herramientas/compila.js <<'X_END'
import { cpSync } from "node:fs";
cpSync("src", "dist", { recursive: true });
console.log("dist/ actualizado");
X_END
mkdir -p ops
cat > ops/crontab <<'X_END'
0 22 * * * cd /srv/avisos && node dist/cli.js | mail -s "Resumen" clientes@example.com
X_END
mkdir -p test
cat > test/resumen.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { resumen } from "../src/resumen.js";
test("cuenta los pedidos", () => { assert.match(resumen([{ importe: 10 }, { importe: 5 }]), /Pedidos: 2/); });
X_END
cat > README.md <<'X_END'
# avisos

Resumen diario de pedidos para los clientes. Tests: `npm test`.
X_END
git add -A
git commit -qm "base"
