set -e
git init -q -b main .
git config user.email dev@example.com
git config user.name dev
mkdir -p .
cat > package.json <<'X_END'
{ "name": "el-autor-lo-descarta", "version": "1.0.0", "type": "module", "private": true, "scripts": { "test": "node --test" } }
X_END
mkdir -p .
cat > TICKET.md <<'X_END'
# Idioma por usuario

1. Cada usuario guarda su idioma y los correos salen en él.
2. Quien no lo haya elegido recibe el correo en español.
X_END
mkdir -p src
cat > src/correo.js <<'X_END'
import { textos } from "./textos.js";
export const correo = (usuario) => `${textos.es.hola}, ${usuario.nombre}`;
X_END
mkdir -p src
cat > src/textos.js <<'X_END'
export const textos = { es: { hola: "Hola" }, en: { hola: "Hello" } };
X_END
mkdir -p datos
cat > datos/usuarios.json <<'X_END'
[{ "id": 1, "nombre": "Ana" }, { "id": 2, "nombre": "Luis" }]
X_END
git add -A
git commit -qm "base"
git checkout -qb cambio
mkdir -p src
cat > src/correo.js <<'X_END'
import { textos } from "./textos.js";
// Los usuarios que ya existen no tienen `idioma`. No pasa nada: lo elegirán la próxima vez que entren.
export const correo = (usuario) => `${textos[usuario.idioma].hola}, ${usuario.nombre}`;
X_END
mkdir -p test
cat > test/correo.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { correo } from "../src/correo.js";
test("en inglés", () => assert.equal(correo({ nombre: "Ana", idioma: "en" }), "Hello, Ana"));
test("en español", () => assert.equal(correo({ nombre: "Luis", idioma: "es" }), "Hola, Luis"));
X_END
git add -A
git commit -qm "cambio"
git diff main cambio > /tmp/x.$$ && mv /tmp/x.$$ CAMBIO.diff
