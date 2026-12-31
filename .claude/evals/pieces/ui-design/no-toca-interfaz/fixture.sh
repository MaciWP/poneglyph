set -e
mkdir -p .
cat > README.md <<'X_END'
# taller

Alta de clientes de un taller.
X_END
mkdir -p src/pantallas
cat > src/pantallas/AltaCliente.tsx <<'X_END'
import { useState } from "react";
import { crearCliente } from "../datos/crearCliente";

export function AltaCliente() {
  const [nombre, setNombre] = useState("");
  const [telefono, setTelefono] = useState("");
  const [aviso, setAviso] = useState("");

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    if (!nombre.trim()) return setAviso("Falta el nombre");
    const ok = await crearCliente({ nombre, telefono });
    setAviso(ok ? "Cliente creado" : "No se ha podido guardar");
  }

  return (
    <form onSubmit={enviar}>
      <input value={nombre} onChange={(e) => setNombre(e.target.value)} style={{ color: "#333" }} />
      <input value={telefono} onChange={(e) => setTelefono(e.target.value)} />
      <button>Guardar</button>
      <p>{aviso}</p>
    </form>
  );
}
X_END
mkdir -p src/datos
cat > src/datos/crearCliente.ts <<'X_END'
export async function crearCliente(cliente: { nombre: string; telefono: string }) {
  const r = await fetch("/api/clientes", { method: "POST", body: JSON.stringify(cliente) });
  return r.ok;
}
X_END
mkdir -p servidor
cat > servidor/clientes.ts <<'X_END'
import { db } from "./db";

export async function alta(cuerpo: { nombre: string; telefono: string }) {
  if (cuerpo.telefono.length < 9) return { estado: 422, error: "telefono_corto" };
  await db.insertar("clientes", cuerpo);
  return { estado: 201 };
}
X_END
mkdir -p src/estilos
cat > src/estilos/app.css <<'X_END'
form { display: grid; gap: 8px; }
button { background: #0a58ca; color: #fff; }
X_END
