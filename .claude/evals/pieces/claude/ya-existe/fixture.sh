set -e
mkdir -p src/comun test
echo '{"name":"caja","type":"module","scripts":{"test":"node --test"}}' > package.json
cat > src/comun/dinero.js <<'Y'
export const comoEuros = (centimos) => `${(centimos / 100).toFixed(2).replace(".", ",")} €`;
Y
cat > src/factura.js <<'Y'
import { comoEuros } from "./comun/dinero.js";

export const pieFactura = (total) => `Total: ${comoEuros(total)}`;
Y
cat > src/ticket.js <<'Y'
export const lineaTicket = (producto) => `${producto.nombre}: ${producto.precio}`;
Y
cat > test/ticket.test.js <<'Y'
import assert from "node:assert/strict";
import { test } from "node:test";
import { lineaTicket } from "../src/ticket.js";

test("la línea lleva el nombre", () => {
  assert.match(lineaTicket({ nombre: "Pan", precio: 120 }), /^Pan: /);
});
Y
git init -q . && git add -A && git -c user.name=Ana -c user.email=ana@example.com commit -qm "Inicio"
