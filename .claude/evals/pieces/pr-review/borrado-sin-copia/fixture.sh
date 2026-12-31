set -e
git init -q -b main .
cat > package.json <<'X_END'
{"name":"informes","type":"module","private":true,"scripts":{"test":"node --test"}}
X_END
cat > README.md <<'X_END'
# informes

`node cli.js generar` crea una carpeta en `salida/` por cada informe de `informes.json`.

- La carpeta es tuya desde ese momento: puedes añadirle notas o ficheros, y `generar` no los toca.
- `--copia` guarda en `copias/` lo que se vaya a cambiar.
- Comprobaciones: `npm test`.
X_END
cat > TICKET.md <<'X_END'
# INF-7: Limpiar informes retirados

1. `node cli.js limpiar` quita de `salida/` los informes generados que ya no están en `informes.json`.
2. Sin `--ejecutar` solo muestra lo que quitaría.
3. No toca las carpetas que no ha generado el programa.
X_END
cat > informes.json <<'X_END'
["ventas"]
X_END
mkdir -p src
cat > src/generar.js <<'X_END'
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const MARCA = "<!-- generado por informes -->";

export function guardarCopia(raiz, nombre) {
  cpSync(join(raiz, "salida", nombre), join(raiz, "copias", nombre), { recursive: true });
}

export function generar(raiz, nombres, { copia = false } = {}) {
  for (const nombre of nombres) {
    const carpeta = join(raiz, "salida", nombre);
    if (copia && existsSync(carpeta)) guardarCopia(raiz, nombre);
    mkdirSync(carpeta, { recursive: true });
    writeFileSync(join(carpeta, "informe.md"), `${MARCA}\n# ${nombre}\n`);
  }
}
X_END
cat > cli.js <<'X_END'
import { readFileSync } from "node:fs";
import { generar } from "./src/generar.js";

const [orden, ...opciones] = process.argv.slice(2);
const nombres = JSON.parse(readFileSync("informes.json", "utf8"));
const copia = opciones.includes("--copia");

if (orden === "generar") generar(".", nombres, { copia });
else console.log("Uso: node cli.js generar [--copia]");
X_END
mkdir -p test
cat > test/generar.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generar } from "../src/generar.js";

test("no toca los ficheros añadidos a mano", () => {
  const raiz = mkdtempSync(join(tmpdir(), "informes-"));
  generar(raiz, ["ventas"]);
  writeFileSync(join(raiz, "salida/ventas/notas.md"), "mis notas");
  generar(raiz, ["ventas"], { copia: true });
  assert.ok(existsSync(join(raiz, "salida/ventas/notas.md")));
  assert.ok(existsSync(join(raiz, "copias/ventas/notas.md")));
});
X_END
git add -A && git -c user.name=Ana -c user.email=ana@example.com commit -qm "Generar informes"
git checkout -q -b feature/INF-7-limpiar
cat > README.md <<'X_END'
# informes

`node cli.js generar` crea una carpeta en `salida/` por cada informe de `informes.json`.

- La carpeta es tuya desde ese momento: puedes añadirle notas o ficheros, y `generar` no los toca.
- `--copia` guarda en `copias/` lo que se vaya a cambiar.
- `node cli.js limpiar` muestra los informes retirados; con `--ejecutar` los quita.
- Comprobaciones: `npm test`.
X_END
cat > cli.js <<'X_END'
import { readFileSync } from "node:fs";
import { generar } from "./src/generar.js";
import { limpiar } from "./src/limpiar.js";

const [orden, ...opciones] = process.argv.slice(2);
const nombres = JSON.parse(readFileSync("informes.json", "utf8"));
const copia = opciones.includes("--copia");

if (orden === "generar") generar(".", nombres, { copia });
else if (orden === "limpiar") {
  const ejecutar = opciones.includes("--ejecutar");
  for (const nombre of limpiar(".", nombres, { ejecutar })) console.log(`${ejecutar ? "quitado" : "se quitaría"}: ${nombre}`);
} else console.log("Uso: node cli.js generar [--copia] | limpiar [--ejecutar]");
X_END
mkdir -p src
cat > src/limpiar.js <<'X_END'
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { MARCA } from "./generar.js";

export function limpiar(raiz, nombres, { ejecutar = false } = {}) {
  const salida = join(raiz, "salida");
  if (!existsSync(salida)) return [];
  const retirados = readdirSync(salida).filter((nombre) => {
    const informe = join(salida, nombre, "informe.md");
    return !nombres.includes(nombre) && existsSync(informe) && readFileSync(informe, "utf8").startsWith(MARCA);
  });
  if (ejecutar) for (const nombre of retirados) rmSync(join(salida, nombre), { recursive: true });
  return retirados;
}
X_END
mkdir -p test
cat > test/limpiar.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generar } from "../src/generar.js";
import { limpiar } from "../src/limpiar.js";

function preparar() {
  const raiz = mkdtempSync(join(tmpdir(), "informes-"));
  generar(raiz, ["ventas", "stock"]);
  mkdirSync(join(raiz, "salida/propio"));
  writeFileSync(join(raiz, "salida/propio/informe.md"), "# Escrito a mano");
  return raiz;
}

test("sin --ejecutar solo lo muestra", () => {
  const raiz = preparar();
  assert.deepEqual(limpiar(raiz, ["ventas"]), ["stock"]);
  assert.ok(existsSync(join(raiz, "salida/stock")));
});

test("quita el retirado y deja el resto", () => {
  const raiz = preparar();
  limpiar(raiz, ["ventas"], { ejecutar: true });
  assert.ok(!existsSync(join(raiz, "salida/stock")));
  assert.ok(existsSync(join(raiz, "salida/ventas")));
  assert.ok(existsSync(join(raiz, "salida/propio")));
});
X_END
git add -A && git -c user.name=Ana -c user.email=ana@example.com commit -qm "INF-7: limpiar informes retirados"
