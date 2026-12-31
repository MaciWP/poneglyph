set -e
mkdir -p docs
cat > docs/decisiones.md <<'X'
# Decisiones

- Las descargas para Excel son CSV con punto y coma, con `aCsv` de `src/comun/csv.js`.
- Hay tres papeles: `comercial`, `administracion` y `direccion`.
X
mkdir -p src/comun
cat > src/comun/csv.js <<'X'
export const aCsv = (filas) => filas.map((f) => f.join(";")).join("\n");
X
mkdir -p src
cat > src/pedidos.js <<'X'
// comercialId queda vacío en los pedidos de la web. Al dar de baja a un comercial sus pedidos conservan su id.
export const campos = ["id", "cliente", "fecha", "importe", "coste", "margen", "comercialId"];
export const listarPedidos = (db) => db.pedidos.todos();
X
mkdir -p src/informes
cat > src/informes/antiguo.js <<'X'
import { listarPedidos } from "../pedidos.js";

export const ventasPorMes = async (db) => agrupar(await listarPedidos(db));
// Contabilidad lo descarga el día 1 de cada mes.
export const cierreMensual = async (db, mes) => (await listarPedidos(db)).filter((p) => p.fecha.startsWith(mes));

const agrupar = (pedidos) => Object.groupBy(pedidos, (p) => p.fecha.slice(0, 7));
X
mkdir -p src/informes
cat > src/informes/nuevo.js <<'X'
import { listarPedidos } from "../pedidos.js";

export const ventasPorMes = async (db) => Object.groupBy(await listarPedidos(db), (p) => p.fecha.slice(0, 7));
X
