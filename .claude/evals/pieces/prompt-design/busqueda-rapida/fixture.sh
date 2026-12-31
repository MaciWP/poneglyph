set -e
mkdir -p src docs
cat > src/busqueda.js <<'E'
const pedidos = require("./datos");
// GET /buscar?q=
exports.buscar = (q) => pedidos.todos().filter((p) => JSON.stringify(p).toLowerCase().includes(q.toLowerCase()));
E
cat > src/datos.js <<'E'
const fs = require("fs");
exports.todos = () => JSON.parse(fs.readFileSync("pedidos.json", "utf8"));
E
echo '[{"id":1,"cliente":"Ana","total":20}]' > pedidos.json
echo 'No se añaden dependencias sin hablarlo antes con el equipo.' > docs/normas.md
