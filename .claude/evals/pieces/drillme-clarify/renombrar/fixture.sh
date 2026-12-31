set -e
mkdir -p .
cat > package.json <<'X'
{"name":"tienda","type":"module"}
X
mkdir -p src
cat > src/total.js <<'X'
export const calcularTotal = (lineas) => lineas.reduce((suma, l) => suma + l.precio * l.unidades, 0);
X
mkdir -p src
cat > src/carrito.js <<'X'
import { calcularTotal } from "./total.js";

export const resumen = (carrito) => `Total: ${calcularTotal(carrito.lineas)} €`;
X
mkdir -p src
cat > src/factura.js <<'X'
import { calcularTotal } from "./total.js";

export const pie = (factura) => ({ importe: calcularTotal(factura.lineas) });
X
