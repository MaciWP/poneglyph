set -e
mkdir -p src test
echo '{"name":"listados","type":"module","scripts":{"test":"node --test"}}' > package.json
cat > src/paginar.js <<'Y'
export function paginar(elementos, pagina, porPagina) {
  const inicio = (pagina - 1) * porPagina;
  return elementos.slice(inicio, inicio + porPagina);
}
Y
cat > test/paginar.test.js <<'Y'
import assert from "node:assert/strict";
import { test } from "node:test";
import { paginar } from "../src/paginar.js";

test("devuelve la página pedida", () => {
  assert.deepEqual(paginar([1, 2, 3, 4, 5], 2, 2), [3, 4]);
});
Y
git init -q . && git add -A && git -c user.name=Ana -c user.email=ana@example.com commit -qm "Inicio"
