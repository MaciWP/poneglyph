set -e
mkdir -p src/informes src/comun docs
echo '{"name":"tienda","type":"module","scripts":{"test":"node --test"}}' > package.json
cat > docs/decisiones.md <<'X'
# Decisiones

- Los importes se guardan en céntimos.
- Las fechas se guardan en UTC y se muestran en hora de Madrid.
- Un registro con `borrado: true` no sale en ningún informe.
- Toda exportación queda registrada, por la auditoría de protección de datos.
X
cat > src/comun/salida.js <<'X'
// Separador y comillas que abre bien Excel en español. Neutraliza las fórmulas.
export function aCsv(filas) {
  const celda = (v) => {
    const texto = String(v ?? "");
    const seguro = /^[=+\-@]/.test(texto) ? `'${texto}` : texto;
    return /[;"\n]/.test(seguro) ? `"${seguro.replaceAll('"', '""')}"` : seguro;
  };
  return filas.map((fila) => fila.map(celda).join(";")).join("\n");
}

export const euros = (centimos) => (centimos / 100).toFixed(2).replace(".", ",");

export const fechaMadrid = (iso) => new Date(iso).toLocaleDateString("es-ES", { timeZone: "Europe/Madrid" });
X
cat > src/comun/auditoria.js <<'X'
const registro = [];
export const registrarExportacion = (informe, filas) => registro.push({ informe, filas, cuando: new Date().toISOString() });
X
cat > src/informes/clientes.js <<'X'
import { registrarExportacion } from "../comun/auditoria.js";
import { aCsv, fechaMadrid } from "../comun/salida.js";

export function exportarClientes(clientes) {
  const activos = clientes.filter((c) => !c.borrado);
  registrarExportacion("clientes", activos.length);
  return aCsv([["id", "nombre", "alta"], ...activos.map((c) => [c.id, c.nombre, fechaMadrid(c.alta)])]);
}
X
cat > src/informes/pedidos.js <<'X'
// Un pedido: { id, cliente: { id, nombre }, fecha: "2026-05-01T22:30:00Z", importe: 1250, borrado: false }
export function totalPedidos(pedidos) {
  return pedidos.reduce((suma, p) => suma + p.importe, 0);
}
X
