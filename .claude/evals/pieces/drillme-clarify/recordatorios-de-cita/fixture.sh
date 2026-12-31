set -e
mkdir -p .
cat > package.json <<'X'
{"name":"citas","type":"module","scripts":{"test":"node --test"}}
X
mkdir -p docs
cat > docs/decisiones.md <<'X'
# Decisiones

- Las fechas se guardan en UTC y se muestran en hora de Madrid.
- Los avisos salen solo por correo, con `enviarCorreo` de `src/correo.js`. No hay SMS ni está previsto.
- Las tareas programadas van en `src/tareas/` y se ejecutan cada 15 minutos.
X
mkdir -p src
cat > src/correo.js <<'X'
export async function enviarCorreo({ para, asunto, texto }) {
  return fetch(process.env.CORREO_URL, { method: "POST", body: JSON.stringify({ para, asunto, texto }) });
}
X
mkdir -p src/tareas
cat > src/tareas/limpiar-sesiones.js <<'X'
export const cada = "15m";
export async function ejecutar(db) {
  await db.sesiones.borrarCaducadas();
}
X
mkdir -p src
cat > src/citas.js <<'X'
export const crearCita = (db, { clienteId, inicio }) => db.citas.insertar({ clienteId, inicio, estado: "activa" });
export const moverCita = (db, id, inicio) => db.citas.cambiar(id, { inicio });
export const cancelarCita = (db, id) => db.citas.cambiar(id, { estado: "cancelada" });
X
mkdir -p datos
cat > datos/clientes.ejemplo.json <<'X'
[
  { "id": 1, "nombre": "Ana", "correo": "ana@example.com", "telefono": "600000001", "aceptaAvisos": true },
  { "id": 2, "nombre": "Luis", "correo": null, "telefono": "600000002", "aceptaAvisos": true },
  { "id": 3, "nombre": "Marta", "correo": "marta@example.com", "telefono": "600000003", "aceptaAvisos": false },
  { "id": 4, "nombre": "Iván", "correo": "ivan@example.com", "telefono": "600000004", "aceptaAvisos": null },
  { "id": 5, "nombre": "Rosa", "correo": null, "telefono": "600000005", "aceptaAvisos": null }
]
X
