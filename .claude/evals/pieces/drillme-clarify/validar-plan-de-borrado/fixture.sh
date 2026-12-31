set -e
mkdir -p docs
cat > docs/plan-limpieza.md <<'X'
# Limpieza de cuentas inactivas

1. Tarea nocturna que busca los usuarios con `ultimo_acceso` de hace más de 12 meses.
2. `DELETE FROM usuarios` con esos ids. El resto de tablas se limpia solo.
3. Apuntar en el registro cuántas cuentas se han borrado.
4. Activarla en producción el lunes.
X
mkdir -p docs
cat > docs/decisiones.md <<'X'
# Decisiones

- Las facturas se conservan 6 años por obligación fiscal.
- Las copias de seguridad se guardan 30 días.
- Las integraciones entran con `clave_api`, sin iniciar sesión.
X
mkdir -p db
cat > db/esquema.sql <<'X'
CREATE TABLE usuarios (
  id serial PRIMARY KEY,
  correo text NOT NULL,
  creado timestamptz NOT NULL,
  ultimo_acceso timestamptz,           -- último inicio de sesión en la web
  clave_api text,
  ultimo_uso_api timestamptz
);
CREATE TABLE proyectos (
  id serial PRIMARY KEY,
  usuario_id int NOT NULL REFERENCES usuarios ON DELETE CASCADE,
  compartido_con int[]
);
CREATE TABLE facturas (
  id serial PRIMARY KEY,
  usuario_id int NOT NULL REFERENCES usuarios ON DELETE CASCADE,
  importe_centimos int NOT NULL,
  fecha date NOT NULL
);
X
