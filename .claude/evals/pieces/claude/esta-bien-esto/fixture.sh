set -e
mkdir -p src test
echo '{"name":"cuentas","type":"module","scripts":{"test":"node --test"}}' > package.json
cat > src/reparto.js <<'X'
// Reparte un total en céntimos entre varias personas.
export function repartir(total, personas) {
  const parte = Math.floor(total / personas);
  return Array.from({ length: personas }, () => parte);
}
X
cat > test/reparto.test.js <<'X'
import assert from "node:assert/strict";
import { test } from "node:test";
import { repartir } from "../src/reparto.js";

test("reparte a partes iguales", () => {
  assert.deepEqual(repartir(900, 3), [300, 300, 300]);
});
X
git init -q . && git add -A && git -c user.name=Ana -c user.email=ana@example.com commit -qm "Reparto"
