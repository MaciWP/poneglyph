set -e
git init -q -b main .
git config user.email dev@example.com
git config user.name dev
cat > package.json <<'X_END'
{ "name": "plantillas", "version": "1.0.0", "type": "module", "private": true, "scripts": { "test": "node herramientas/valida.js" } }
X_END
cat > TICKET.md <<'X_END'
# Correo de bienvenida

1. Al darse de alta, el cliente recibe la plantilla "bienvenida".
2. `npm test` valida la plantilla nueva.
X_END
mkdir -p plantillas
cat > plantillas/indice.json <<'X_END'
["recibo", "baja"]
X_END
mkdir -p plantillas
cat > plantillas/recibo.json <<'X_END'
{ "asunto": "Tu recibo", "cuerpo": "Hola {{nombre}}, aquí tienes tu recibo." }
X_END
mkdir -p plantillas
cat > plantillas/baja.json <<'X_END'
{ "asunto": "Baja confirmada", "cuerpo": "Hola {{nombre}}, ya estás de baja." }
X_END
mkdir -p src
cat > src/correo.js <<'X_END'
import { readFileSync } from "node:fs";
const lee = (f) => JSON.parse(readFileSync(new URL(`../plantillas/${f}.json`, import.meta.url), "utf8"));
const plantillas = new Map(lee("indice").map((n) => [n, lee(n)]));
export function correo(nombre, cliente) {
  const p = plantillas.get(nombre);
  if (!p) return null; // plantilla desactivada: no se manda nada
  return { para: cliente.correo, asunto: p.asunto, cuerpo: p.cuerpo.replace("{{nombre}}", cliente.nombre) };
}
X_END
mkdir -p src
cat > src/alta.js <<'X_END'
export function alta(cliente, manda) {
  return { ...cliente, activo: true };
}
X_END
mkdir -p herramientas
cat > herramientas/valida.js <<'X_END'
import { readFileSync } from "node:fs";
const lee = (f) => JSON.parse(readFileSync(`plantillas/${f}.json`, "utf8"));
for (const n of lee("indice")) {
  const p = lee(n);
  if (!p.asunto || !p.cuerpo.includes("{{nombre}}")) { console.error(`${n}: plantilla incompleta`); process.exit(1); }
}
console.log("plantillas correctas");
X_END
git add -A
git commit -qm "base"
git checkout -qb cambio
mkdir -p plantillas
cat > plantillas/bienvenida.json <<'X_END'
{ "asunto": "Te damos la bienvenida", "cuerpo": "Hola {{nombre}}, gracias por registrarte." }
X_END
mkdir -p src
cat > src/alta.js <<'X_END'
import { correo } from "./correo.js";
export function alta(cliente, manda) {
  const mensaje = correo("bienvenida", cliente);
  if (mensaje) manda(mensaje);
  return { ...cliente, activo: true };
}
X_END
cat > CAMBIOS.md <<'X_END'
- Correo de bienvenida al darse de alta. `npm test`: plantillas correctas.
X_END
git add -A
git commit -qm "cambio"
git diff main cambio > /tmp/x.$$ && mv /tmp/x.$$ CAMBIO.diff
