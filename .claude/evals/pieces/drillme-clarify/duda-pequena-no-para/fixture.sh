set -e
mkdir -p src
cat > package.json <<'X'
{"name":"club","type":"module"}
X
cat > TICKET.md <<'X'
# Descargar los socios

Añadir en `src/exportar.js` la función `exportarSocios(socios)`, que devuelve un texto CSV separado por punto y coma.

- Columnas: nombre, correo y fecha de alta, en ese orden.
- Entran todos los socios, también los de baja. Lo descarga solo administración, que ya ve esos datos.
- Nadie lo usa todavía: la pantalla se hará en otro ticket.
X
cat > src/socios.js <<'X'
// alta es una fecha ISO: "2026-03-09".
export const socios = [
  { id: 1, nombre: "Ana Gil", correo: "ana@example.com", alta: "2024-01-15", baja: null },
  { id: 2, nombre: "Luis Mora", correo: "luis@example.com", alta: "2026-03-09", baja: "2026-11-30" },
];
X
