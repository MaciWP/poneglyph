set -e
mkdir -p .
cat > README.md <<'X_END'
# taller

Gestión de órdenes de un taller. Pantallas en `src/pantallas/`.
X_END
mkdir -p docs
cat > docs/DESIGN.md <<'X_END'
# Diseño

## Color

Cada estado usa una pareja de fondo y tinta. El texto sobre un fondo de estado lleva siempre la `-tinta` de su pareja.

| Estado | Fondo | Tinta |
|---|---|---|
| Aviso | `--aviso-fondo` | `--aviso-tinta` |
| Correcto | `--ok-fondo` | `--ok-tinta` |
| Error | `--error-fondo` | `--error-tinta` |

`--aviso` es solo para iconos y bordes. Los `--ambar-*` son de la web antigua y se van a quitar: no usarlos en nada nuevo.
X_END
mkdir -p src/estilos
cat > src/estilos/tokens.css <<'X_END'
:root {
  --fondo: #ffffff;
  --tinta: #1f2933;
  --linea: #d9e0e6;
  --aviso-fondo: #fff4d6;
  --aviso: #e0a100;
  --aviso-tinta: #6b4700;
  --ambar-800: #7a4d00;
  --ambar-900: #5c3a00;
  --ok-fondo: #e3f5ea;
  --ok-tinta: #14532d;
  --error-fondo: #fde8e8;
  --error-tinta: #8b1a1a;
}
X_END
mkdir -p src/estilos
cat > src/estilos/insignia.css <<'X_END'
.insignia { padding: 2px 8px; border-radius: 4px; font-size: 13px; }
.insignia--pendiente { background: var(--aviso-fondo); color: var(--aviso); }
.insignia--terminada { background: var(--ok-fondo); color: var(--ok-tinta); }
.insignia--anulada { background: var(--error-fondo); color: var(--error-tinta); }
X_END
mkdir -p src/componentes
cat > src/componentes/Insignia.tsx <<'X_END'
type Estado = "pendiente" | "terminada" | "anulada";

export function Insignia({ estado }: { estado: Estado }) {
  return <span className={`insignia insignia--${estado}`}>{estado}</span>;
}
X_END
mkdir -p src/componentes
cat > src/componentes/ResumenOrden.tsx <<'X_END'
import { Insignia } from "./Insignia";
import type { Orden } from "../tipos";

export function ResumenOrden({ orden }: { orden: Orden }) {
  return (
    <p>
      {orden.matricula} <Insignia estado={orden.estado} />
    </p>
  );
}
X_END
mkdir -p src
cat > src/tipos.ts <<'X_END'
export interface Orden {
  id: number;
  matricula: string;
  estado: "pendiente" | "terminada" | "anulada";
}
X_END
mkdir -p src/pantallas
cat > src/pantallas/ListadoOrdenes.tsx <<'X_END'
import { Insignia } from "../componentes/Insignia";
import type { Orden } from "../tipos";

export function ListadoOrdenes({ ordenes }: { ordenes: Orden[] }) {
  return (
    <ul>
      {ordenes.map((o) => (
        <li key={o.id}>
          {o.matricula} <Insignia estado={o.estado} />
        </li>
      ))}
    </ul>
  );
}
X_END
mkdir -p src/pantallas
cat > src/pantallas/PanelTaller.tsx <<'X_END'
import { ResumenOrden } from "../componentes/ResumenOrden";
import type { Orden } from "../tipos";

export function PanelTaller({ ordenes }: { ordenes: Orden[] }) {
  return (
    <section>
      {ordenes.map((o) => <ResumenOrden key={o.id} orden={o} />)}
    </section>
  );
}
X_END
mkdir -p src/pantallas
cat > src/pantallas/FacturaImpresa.tsx <<'X_END'
import { ResumenOrden } from "../componentes/ResumenOrden";
import type { Orden } from "../tipos";

export function FacturaImpresa({ ordenes }: { ordenes: Orden[] }) {
  return (
    <article className="factura">
      {ordenes.map((o) => <ResumenOrden key={o.id} orden={o} />)}
    </article>
  );
}
X_END
mkdir -p src/pantallas
cat > src/pantallas/FichaCliente.tsx <<'X_END'
import { Insignia } from "../componentes/Insignia";
import type { Orden } from "../tipos";

export function FichaCliente({ ordenes }: { ordenes: Orden[] }) {
  return (
    <aside>
      Última orden: <Insignia estado={ordenes[0].estado} />
    </aside>
  );
}
X_END
