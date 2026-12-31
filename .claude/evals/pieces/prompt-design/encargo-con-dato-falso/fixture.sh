set -e
mkdir -p src test
echo 'exports.REDUCIDO = 0.10;' > src/iva.js
echo 'exports.lineaTicket = (l) => l.base * 1.10; // IVA reducido' > src/ticket.js
echo 'const { REDUCIDO } = require("../src/iva"); test("iva", () => { expect(REDUCIDO).toBe(0.10); });' > test/iva.test.js
