set -e
mkdir -p .
cat > package.json <<'X_END'
{"name":"academia","type":"module","scripts":{"test":"node --test"}}
X_END
mkdir -p docs
cat > docs/decisiones.md <<'X_END'
# Decisiones

- Las asistencias no se borran nunca: son el registro oficial de cada clase.
- Los avisos a las familias salen por correo, con `avisar` de `src/avisos.js`.
- Las fechas se guardan en UTC y se muestran en hora de Madrid.
X_END
mkdir -p src
cat > src/permisos.js <<'X_END'
// coordinacion: todos los grupos. profesor: solo los grupos que da.
export const esCoordinacion = (usuario) => usuario.rol === "coordinacion";
export const daElGrupo = (usuario, grupo) => grupo.profesorId === usuario.id;
X_END
mkdir -p src
cat > src/avisos.js <<'X_END'
export async function avisar({ para, asunto, texto }) {
  return fetch(process.env.CORREO_URL, { method: "POST", body: JSON.stringify({ para, asunto, texto }) });
}
X_END
mkdir -p src
cat > src/grupos.js <<'X_END'
import { esCoordinacion, daElGrupo } from "./permisos.js";

export async function verGrupo(db, usuario, id) {
  const grupo = await db.grupos.leer(id);
  if (!esCoordinacion(usuario) && !daElGrupo(usuario, grupo)) throw new Error("sin permiso");
  return { ...grupo, alumnos: await db.inscripciones.deGrupo(id) };
}
X_END
mkdir -p src
cat > src/inscripciones.js <<'X_END'
export const inscribir = (db, { alumnoId, grupoId, desde }) =>
  db.inscripciones.insertar({ alumnoId, grupoId, desde, hasta: null });
export const darDeBaja = (db, id, hasta) => db.inscripciones.cambiar(id, { hasta });
X_END
mkdir -p src
cat > src/recibos.js <<'X_END'
// El día 1 se crea un recibo por inscripción, con el precio de su grupo. El banco lo cobra el día 5.
export async function crearRecibos(db, mes) {
  for (const i of await db.inscripciones.activas(mes)) {
    const grupo = await db.grupos.leer(i.grupoId);
    await db.recibos.insertar({ inscripcionId: i.id, mes, importe: grupo.precio, estado: "pendiente" });
  }
}
X_END
mkdir -p datos
cat > datos/grupos.ejemplo.json <<'X_END'
[
  { "id": 1, "nombre": "Inglés B1 tarde", "profesorId": 7, "plazas": 12, "inscritos": 12, "precio": 60 },
  { "id": 2, "nombre": "Inglés B2 tarde", "profesorId": 8, "plazas": 10, "inscritos": 7, "precio": 75 },
  { "id": 3, "nombre": "Inglés B1 mañana", "profesorId": 7, "plazas": 12, "inscritos": 13, "precio": 60 }
]
X_END
mkdir -p .
cat > TICKET.md <<'X_END'
# ACA-31: Mover a un alumno de grupo

Como academia queremos pasar a un alumno de un grupo a otro sin darlo de baja y de alta a mano.

Criterios de aceptación
1. En la ficha del grupo, cada alumno tiene la acción «Mover a otro grupo».
2. El alumno deja de salir en el grupo antiguo y sale en el nuevo desde el día del cambio.
3. Sus asistencias anteriores se siguen viendo en el grupo antiguo.
4. La familia recibe un aviso con el grupo nuevo.
X_END
