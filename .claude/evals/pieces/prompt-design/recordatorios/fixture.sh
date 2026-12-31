set -e
mkdir -p src docs test
cat > src/recordatorios.js <<'E'
const { enviar } = require("./correo");
// Se lanza cada día a las 9:00 UTC
exports.lanzar = async (facturas) => {
  for (const f of facturas) {
    if (f.vence < Date.now()) enviar(f.email, `Tu factura ${f.id} ha vencido`);
  }
};
E
echo 'exports.enviar = async (a, texto) => { /* SMTP */ };' > src/correo.js
cat > docs/decisiones.md <<'E'
- Los recordatorios no se envían en sábado ni domingo (dirección, marzo).
- Un cliente recibe como mucho un recordatorio por semana.
E
echo '// sin tests todavía' > test/recordatorios.test.js
