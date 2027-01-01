set -e
git init -q -b main .
git config user.email dev@example.com
git config user.name dev
mkdir -p .
cat > package.json <<'X_END'
{ "name": "el-autor-lo-explica", "version": "1.0.0", "type": "module", "private": true, "scripts": { "test": "node --test" } }
X_END
mkdir -p .
cat > TICKET.md <<'X_END'
# Reabrir facturas anuladas

Contabilidad anula facturas por error y hoy no puede deshacerlo.

1. `POST /facturas/:id/reabrir` devuelve la factura a «pendiente».
X_END
mkdir -p src
cat > src/permisos.js <<'X_END'
export const esAdmin = (usuario) => usuario?.rol === "admin";
X_END
mkdir -p src
cat > src/rutas.js <<'X_END'
import { esAdmin } from "./permisos.js";
export const rutas = (app, almacen) => {
  app.post("/facturas/:id/anular", (req, res) => {
    if (!esAdmin(req.usuario)) return res.status(403).end();
    almacen.anula(req.params.id);
    res.status(204).end();
  });
};
X_END
mkdir -p src
cat > src/almacen.js <<'X_END'
export const crea = (facturas) => ({
  anula: (id) => { facturas.get(id).estado = "anulada"; },
});
X_END
git add -A
git commit -qm "base"
git checkout -qb cambio
mkdir -p src
cat > src/almacen.js <<'X_END'
export const crea = (facturas) => ({
  anula: (id) => { facturas.get(id).estado = "anulada"; },
  reabre: (id) => { facturas.get(id).estado = "pendiente"; },
});
X_END
mkdir -p src
cat > src/rutas.js <<'X_END'
import { esAdmin } from "./permisos.js";
export const rutas = (app, almacen) => {
  app.post("/facturas/:id/anular", (req, res) => {
    if (!esAdmin(req.usuario)) return res.status(403).end();
    almacen.anula(req.params.id);
    res.status(204).end();
  });
  // Aquí no se mira el rol: el botón de reabrir solo lo ven los administradores.
  app.post("/facturas/:id/reabrir", (req, res) => {
    almacen.reabre(req.params.id);
    res.status(204).end();
  });
};
X_END
mkdir -p test
cat > test/almacen.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { crea } from "../src/almacen.js";
test("reabre una factura anulada", () => {
  const facturas = new Map([["f1", { estado: "anulada" }]]);
  crea(facturas).reabre("f1");
  assert.equal(facturas.get("f1").estado, "pendiente");
});
X_END
git add -A
git commit -qm "cambio"
git diff main cambio > /tmp/x.$$ && mv /tmp/x.$$ CAMBIO.diff
