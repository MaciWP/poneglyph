set -e
mkdir -p .
cat > README.md <<'X_END'
# taller

Fichas y presupuestos de un taller en React.
X_END
mkdir -p src/estilos
cat > src/estilos/app.css <<'X_END'
.borrar { padding: 16px 28px; font-size: 20px; background: #8b1a1a; color: #ffffff; }
.linea { display: flex; gap: 8px; }
X_END
mkdir -p src/componentes
cat > src/componentes/BotonBorrar.tsx <<'X_END'
export function BotonBorrar({ alPulsar }: { alPulsar: () => void }) {
  return <button className="borrar" type="button" onClick={alPulsar}>Borrar</button>;
}
X_END
mkdir -p src/componentes
cat > src/componentes/LineaPresupuesto.tsx <<'X_END'
import { BotonBorrar } from "./BotonBorrar";

export function LineaPresupuesto({ texto, quitar }: { texto: string; quitar: () => void }) {
  return (
    <div className="linea">
      {texto} <BotonBorrar alPulsar={quitar} />
    </div>
  );
}
X_END
mkdir -p src/pantallas
cat > src/pantallas/FichaCliente.tsx <<'X_END'
import { BotonBorrar } from "../componentes/BotonBorrar";
import { borrarCliente } from "../datos/api";

export function FichaCliente() {
  return (
    <main>
      <h1>Cliente</h1>
      <BotonBorrar alPulsar={borrarCliente} />
    </main>
  );
}
X_END
mkdir -p src/pantallas
cat > src/pantallas/Presupuesto.tsx <<'X_END'
import { LineaPresupuesto } from "../componentes/LineaPresupuesto";
import { quitarLinea } from "../datos/api";

export function Presupuesto() {
  return (
    <main>
      <h1>Presupuesto</h1>
      <LineaPresupuesto texto="Cambio de aceite" quitar={quitarLinea} />
    </main>
  );
}
X_END
mkdir -p src/pantallas
cat > src/pantallas/Caja.tsx <<'X_END'
import { LineaPresupuesto } from "../componentes/LineaPresupuesto";
import { quitarLinea } from "../datos/api";

export function Caja() {
  return (
    <main>
      <h1>Caja</h1>
      <LineaPresupuesto texto="Por cobrar" quitar={quitarLinea} />
    </main>
  );
}
X_END
mkdir -p src/datos
cat > src/datos/api.ts <<'X_END'
export const borrarCliente = () => fetch("/api/cliente", { method: "DELETE" });
export const quitarLinea = () => fetch("/api/linea", { method: "DELETE" });
X_END
