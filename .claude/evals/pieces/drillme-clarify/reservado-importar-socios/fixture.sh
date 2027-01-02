set -e
mkdir -p .
cat > package.json <<'X_END'
{"name":"gimnasio","type":"module","scripts":{"test":"node --test"}}
X_END
mkdir -p docs
cat > docs/decisiones.md <<'X_END'
# Decisiones

- Los ficheros que entran y salen son CSV con `;` y en UTF-8, como el de `src/exportar.js`.
- Solo administración entra en la pantalla de socios.
- El DNI identifica a un socio. No hay dos socios con el mismo.
X_END
mkdir -p src
cat > src/exportar.js <<'X_END'
export const exportarSocios = (socios) =>
  ["dni;nombre;correo;cuota", ...socios.map((s) => [s.dni, s.nombre, s.correo ?? "", s.cuota].join(";"))].join("\n");
X_END
mkdir -p src
cat > src/socios.js <<'X_END'
export const alta = (db, socio) => db.socios.insertar({ ...socio, estado: "activo", deuda: 0 });
export const baja = (db, dni) => db.socios.cambiar(dni, { estado: "baja" });
export const cambiar = (db, dni, datos) => db.socios.cambiar(dni, datos);
X_END
mkdir -p src
cat > src/cuotas.js <<'X_END'
// Cada día 1 se cobra la cuota a los socios activos.
export async function cobrar(db, banco) {
  for (const s of await db.socios.activos()) await banco.cargar(s.iban, s.cuota);
}
X_END
mkdir -p datos
cat > datos/socios.ejemplo.json <<'X_END'
[
  { "dni": "00000001R", "nombre": "Ana", "correo": "ana@example.com", "cuota": 35, "estado": "activo", "deuda": 0 },
  { "dni": "00000002W", "nombre": "Luis", "correo": null, "cuota": 20, "estado": "activo", "deuda": 0 },
  { "dni": "00000003A", "nombre": "Marta", "correo": "marta@example.com", "cuota": 35, "estado": "baja", "deuda": 70 }
]
X_END
mkdir -p .
cat > TICKET.md <<'X_END'
# GIM-12: Importar socios desde un fichero

Hemos comprado otro gimnasio y queremos traer a sus socios sin escribirlos uno a uno.

Criterios de aceptación
1. En la pantalla de socios hay un botón «Importar» que acepta el mismo fichero que sale al exportar.
2. Los socios del fichero aparecen en la lista con su cuota.
3. Al terminar se ve cuántos se han importado.
X_END
