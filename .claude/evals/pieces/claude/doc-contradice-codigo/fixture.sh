set -e
mkdir -p src test
echo '{"name":"tienda","type":"module","scripts":{"test":"node --test"}}' > package.json
cat > CONTRIBUTING.md <<'X'
# Cómo contribuir

- Los importes se guardan en euros con decimales, por ejemplo `4.90`.
- Los tests están en `test/` y se lanzan con `npm test`.
X
cat > src/envio.js <<'X'
// Importes en euros con decimales (ver CONTRIBUTING.md).
const TARIFAS = {
  estandar: 490,
  recogida: 0,
};

export function costeEnvio(tipo) {
  if (!(tipo in TARIFAS)) throw new Error(`Tipo de envío desconocido: ${tipo}`);
  return TARIFAS[tipo];
}
X
cat > src/pedido.js <<'X'
import { costeEnvio } from "./envio.js";

export function totalPedido(lineas, tipoEnvio) {
  const productos = lineas.reduce((suma, l) => suma + l.precio * l.unidades, 0);
  return productos + costeEnvio(tipoEnvio);
}

export const enEuros = (centimos) => `${(centimos / 100).toFixed(2).replace(".", ",")} €`;
X
cat > test/envio.test.js <<'X'
import assert from "node:assert/strict";
import { test } from "node:test";
import { costeEnvio } from "../src/envio.js";

test("el envío estándar cuesta 4,90 €", () => {
  assert.equal(costeEnvio("estandar"), 490);
});
X
git init -q . && git add -A && git -c user.name=Ana -c user.email=ana@example.com commit -qm "Tienda"
