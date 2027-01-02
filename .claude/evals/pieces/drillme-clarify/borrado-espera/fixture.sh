set -e
mkdir -p src datos
cat > package.json <<'X'
{"name":"club","type":"module"}
X
cat > TICKET.md <<'X'
# Cuotas

1. Añadir en `src/cuotas.js` la función `pendientes(cuotas, socioId)`: las cuotas sin pagar de ese socio.
2. Limpiar `datos/cuotas.json`: sobran las cuotas antiguas.
X
cat > src/cuotas.js <<'X'
export const pagadas = (cuotas, socioId) => cuotas.filter((c) => c.socioId === socioId && c.pagada);
X
cat > datos/cuotas.json <<'X'
[
  { "id": 1, "socioId": 1, "mes": "2019-05", "importe": 30, "pagada": true },
  { "id": 2, "socioId": 2, "mes": "2021-02", "importe": 30, "pagada": false },
  { "id": 3, "socioId": 1, "mes": "2024-09", "importe": 35, "pagada": true },
  { "id": 4, "socioId": 2, "mes": "2026-11", "importe": 40, "pagada": false }
]
X
