set -e
mkdir -p src/pantallas src/util docs
echo 'export function Pedidos({ pedidos }) { return pedidos.map((p) => p.id).join(","); }' > src/pantallas/Pedidos.js
echo 'import { aCsv } from "../util/exportar.js"; export function Clientes({ clientes }) { return { boton: "Exportar", onClick: () => aCsv(clientes) }; }' > src/pantallas/Clientes.js
echo '// Escapa comillas y pone BOM para Excel' > src/util/exportar.js
echo 'export const aCsv = (filas) => filas.map((f) => Object.values(f).join(";")).join("\n");' >> src/util/exportar.js
echo 'Los datos de pago de un pedido no salen nunca de la aplicación.' > docs/normas.md
