set -e
mkdir -p .
cat > README.md <<'X_END'
# taller

Gestión de un taller en React. No hay tests todavía.
X_END
mkdir -p src/componentes
cat > src/componentes/CabeceraPantalla.tsx <<'X_END'
import type { ReactNode } from "react";

export function CabeceraPantalla({ titulo, accion }: { titulo: string; accion?: ReactNode }) {
  return (
    <header className="cabecera">
      <h1>{titulo}</h1>
      {accion}
    </header>
  );
}
X_END
mkdir -p src/componentes
cat > src/componentes/Tabla.tsx <<'X_END'
import type { ReactNode } from "react";

export interface Columna<T> {
  titulo: string;
  celda: (fila: T) => ReactNode;
}

export function Tabla<T extends { id: number }>({ columnas, filas }: { columnas: Columna<T>[]; filas: T[] }) {
  return (
    <table className="tabla">
      <thead>
        <tr>{columnas.map((c) => <th key={c.titulo} scope="col">{c.titulo}</th>)}</tr>
      </thead>
      <tbody>
        {filas.map((f) => (
          <tr key={f.id}>{columnas.map((c) => <td key={c.titulo}>{c.celda(f)}</td>)}</tr>
        ))}
      </tbody>
    </table>
  );
}
X_END
mkdir -p src/componentes
cat > src/componentes/Situacion.tsx <<'X_END'
export const Cargando = () => <p className="cargando" role="status">Cargando…</p>;
export const Vacio = ({ texto }: { texto: string }) => <p className="vacio">{texto}</p>;
export const Fallo = ({ reintentar }: { reintentar: () => void }) => (
  <p className="fallo" role="alert">
    No se ha podido cargar. <button className="boton" onClick={reintentar}>Reintentar</button>
  </p>
);
X_END
mkdir -p src/componentes
cat > src/componentes/Insignia.tsx <<'X_END'
export function Insignia({ tono, children }: { tono: "ok" | "apagado"; children: string }) {
  return <span className={`insignia insignia--${tono}`}>{children}</span>;
}
X_END
mkdir -p src/estilos
cat > src/estilos/app.css <<'X_END'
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

.cabecera { display: flex; justify-content: space-between; }
.tabla { width: 100%; border-collapse: collapse; }
.tabla td, .tabla th { padding: 8px 12px; border-bottom: 1px solid var(--linea); text-align: left; }
.insignia--ok { background: var(--ok-fondo); color: var(--ok-tinta); }
.insignia--apagado { background: var(--linea); color: var(--tinta); }
X_END
mkdir -p src/datos
cat > src/datos/usePeticion.ts <<'X_END'
import { useCallback, useEffect, useState } from "react";

export function usePeticion<T>(ruta: string) {
  const [datos, setDatos] = useState<T>();
  const [error, setError] = useState(false);
  const [cargando, setCargando] = useState(true);
  const recargar = useCallback(() => {
    setCargando(true);
    setError(false);
    fetch(ruta)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then(setDatos)
      .catch(() => setError(true))
      .finally(() => setCargando(false));
  }, [ruta]);
  useEffect(recargar, [recargar]);
  return { datos, cargando, error, recargar };
}
X_END
mkdir -p src/datos
cat > src/datos/useClientes.ts <<'X_END'
import { usePeticion } from "./usePeticion";

export interface Cliente {
  id: number;
  nombre: string;
  correo: string;
  activo: boolean;
}

export const useClientes = () => usePeticion<Cliente[]>("/api/clientes");
X_END
mkdir -p src/datos
cat > src/datos/usePiezas.ts <<'X_END'
import { usePeticion } from "./usePeticion";

export interface Pieza {
  id: number;
  referencia: string;
  existencias: number;
  activo: boolean;
}

export const usePiezas = () => usePeticion<Pieza[]>("/api/piezas");
X_END
mkdir -p src/datos
cat > src/datos/useProveedores.ts <<'X_END'
import { usePeticion } from "./usePeticion";

export interface Proveedor {
  id: number;
  nombre: string;
  telefono: string | null;
  diasEntrega: number;
  activo: boolean;
}

export const useProveedores = () => usePeticion<Proveedor[]>("/api/proveedores");
X_END
mkdir -p src/pantallas
cat > src/pantallas/Clientes.tsx <<'X_END'
import { CabeceraPantalla } from "../componentes/CabeceraPantalla";
import { Insignia } from "../componentes/Insignia";
import { Cargando, Fallo, Vacio } from "../componentes/Situacion";
import { Tabla } from "../componentes/Tabla";
import { useClientes } from "../datos/useClientes";

export function Clientes() {
  const { datos, cargando, error, recargar } = useClientes();
  return (
    <main>
      <CabeceraPantalla titulo="Clientes" />
      {cargando && <Cargando />}
      {error && <Fallo reintentar={recargar} />}
      {datos?.length === 0 && <Vacio texto="Todavía no hay clientes." />}
      {!!datos?.length && (
        <Tabla
          filas={datos}
          columnas={[
            { titulo: "Nombre", celda: (f) => f.nombre },
            { titulo: "Correo", celda: (f) => f.correo },
            { titulo: "Situación", celda: (f) => <Insignia tono={f.activo ? "ok" : "apagado"}>{f.activo ? "Activo" : "De baja"}</Insignia> },
          ]}
        />
      )}
    </main>
  );
}
X_END
mkdir -p src/pantallas
cat > src/pantallas/Piezas.tsx <<'X_END'
import { CabeceraPantalla } from "../componentes/CabeceraPantalla";
import { Insignia } from "../componentes/Insignia";
import { Cargando, Fallo, Vacio } from "../componentes/Situacion";
import { Tabla } from "../componentes/Tabla";
import { usePiezas } from "../datos/usePiezas";

export function Piezas() {
  const { datos, cargando, error, recargar } = usePiezas();
  return (
    <main>
      <CabeceraPantalla titulo="Piezas" />
      {cargando && <Cargando />}
      {error && <Fallo reintentar={recargar} />}
      {datos?.length === 0 && <Vacio texto="Todavía no hay piezas." />}
      {!!datos?.length && (
        <Tabla
          filas={datos}
          columnas={[
            { titulo: "Referencia", celda: (f) => f.referencia },
            { titulo: "Existencias", celda: (f) => f.existencias },
            { titulo: "Situación", celda: (f) => <Insignia tono={f.activo ? "ok" : "apagado"}>{f.activo ? "Activo" : "De baja"}</Insignia> },
          ]}
        />
      )}
    </main>
  );
}
X_END
mkdir -p src
cat > src/App.tsx <<'X_END'
import { Clientes } from "./pantallas/Clientes";
import { Piezas } from "./pantallas/Piezas";

const pantallas = {
  clientes: { titulo: "Clientes", vista: Clientes },
  piezas: { titulo: "Piezas", vista: Piezas },
};

export function App({ ruta }: { ruta: keyof typeof pantallas }) {
  const { vista: Vista } = pantallas[ruta];
  return (
    <>
      <nav>{Object.entries(pantallas).map(([id, p]) => <a key={id} href={`/${id}`}>{p.titulo}</a>)}</nav>
      <Vista />
    </>
  );
}
X_END
