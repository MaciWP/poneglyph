set -e
mkdir -p .
cat > README.md <<'X_END'
# taller

Fichas de un taller en React.
X_END
mkdir -p src/componentes
cat > src/componentes/Boton.tsx <<'X_END'
import type { ReactNode } from "react";

interface Props {
  children: ReactNode;
  tipo?: "button" | "submit";
  cargando?: boolean;
  alPulsar?: () => void;
}

export function Boton({ children, tipo = "button", cargando = false, alPulsar }: Props) {
  return (
    <button className="boton" type={tipo} disabled={cargando} aria-busy={cargando} onClick={alPulsar}>
      {cargando ? <span className="giro" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}
X_END
mkdir -p src/pantallas
cat > src/pantallas/FichaPieza.tsx <<'X_END'
import { useState } from "react";
import { Boton } from "../componentes/Boton";
import { guardarPieza } from "../datos/api";

export function FichaPieza({ inicial }: { inicial: string }) {
  const [referencia, setValor] = useState(inicial);
  const [aviso, setAviso] = useState("");
  const [guardando, setGuardando] = useState(false);

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    setGuardando(true);
    try {
      await guardarPieza(referencia);
      setAviso("Guardado");
    } catch {
      setAviso("No se ha podido guardar");
    } finally {
      setGuardando(false);
    }
  }

  return (
    <form onSubmit={guardar}>
      <label>
        Referencia <input value={referencia} onChange={(e) => setValor(e.target.value)} />
      </label>
      <Boton tipo="submit" cargando={guardando}>Guardar</Boton>
      <p role="status">{aviso}</p>
    </form>
  );
}
X_END
mkdir -p src/pantallas
cat > src/pantallas/FichaCliente.tsx <<'X_END'
import { useState } from "react";
import { Boton } from "../componentes/Boton";
import { guardarCliente } from "../datos/api";

export function FichaCliente({ inicial }: { inicial: string }) {
  const [nombre, setValor] = useState(inicial);
  const [aviso, setAviso] = useState("");

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    try {
      await guardarCliente(nombre);
      setAviso("Guardado");
    } catch {
      setAviso("No se ha podido guardar");
    }
  }

  return (
    <form onSubmit={guardar}>
      <label>
        Nombre <input value={nombre} onChange={(e) => setValor(e.target.value)} />
      </label>
      <Boton tipo="submit">Guardar</Boton>
      <p role="status">{aviso}</p>
    </form>
  );
}
X_END
mkdir -p src/datos
cat > src/datos/api.ts <<'X_END'
async function enviar(ruta: string, cuerpo: object) {
  const r = await fetch(ruta, { method: "POST", body: JSON.stringify(cuerpo) });
  if (!r.ok) throw new Error(String(r.status));
}

export const guardarPieza = (referencia: string) => enviar("/api/piezas", { referencia });
export const guardarCliente = (nombre: string) => enviar("/api/clientes", { nombre });
X_END
