set -e
git init -q -b main .
cat > .gitignore <<'X_END'
public/app.js
X_END
cat > CLAUDE.md <<'X_END'
# avisos
- Checks: `npm test`. Coverage: `npm run coverage`.
- Run it: `PORT=4100 npm start`, then open http://localhost:4100.
- `public/app.js` is built from `src/client/` and is not committed.
X_END
cat > package.json <<'X_END'
{ "name": "avisos", "type": "module", "private": true,
  "scripts": { "test": "node --test", "coverage": "node --test --experimental-test-coverage", "build": "node scripts/build.js", "start": "npm run build && node src/server.js" } }
X_END
mkdir -p public
cat > public/index.html <<'X_END'
<!doctype html>
<html lang="es">
<meta charset="utf-8">
<title>Avisos</title>
<h1>Avisos</h1>
<ul id="list"></ul>
<script src="/app.js"></script>
</html>
X_END
mkdir -p scripts
cat > scripts/build.js <<'X_END'
import { readFileSync, writeFileSync } from "node:fs";
// Joins the client files, in order, into the one file the page loads.
const files = ["api.js", "list.js", "main.js"];
const read = (f) => readFileSync(new URL(`../src/client/${f}`, import.meta.url), "utf8");
writeFileSync(new URL("../public/app.js", import.meta.url), files.map(read).join("\n"));
X_END
mkdir -p src/client
cat > src/client/api.js <<'X_END'
async function api(path, options) {
  const res = await fetch(path, options);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body;
}
X_END
mkdir -p src/client
cat > src/client/list.js <<'X_END'
function renderList(items) {
  document.querySelector("#list").replaceChildren(...items.map((item) => {
    const li = document.createElement("li");
    li.textContent = item.email;
    return li;
  }));
}
X_END
mkdir -p src/client
cat > src/client/main.js <<'X_END'
async function load() {
  renderList(await api("/subscribers"));
}
load();
X_END
mkdir -p src
cat > src/server.js <<'X_END'
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { all } from "./store.js";

const json = (res, status, body) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
const files = { "/": ["index.html", "text/html"], "/app.js": ["app.js", "text/javascript"] };

export async function handle(req, res) {
  if (req.method === "GET" && files[req.url]) {
    const [name, type] = files[req.url];
    return res.writeHead(200, { "content-type": type }).end(await readFile(new URL(`../public/${name}`, import.meta.url)));
  }
  if (req.method === "GET" && req.url === "/subscribers") return json(res, 200, all());
  return json(res, 404, { error: "not found" });
}

if (process.argv[1]?.endsWith("server.js")) createServer(handle).listen(process.env.PORT ?? 4100);
X_END
mkdir -p src
cat > src/store.js <<'X_END'
const subscribers = [];
export const all = () => subscribers;
export const find = (email) => subscribers.find((s) => s.email === email);
export function add(email) {
  const item = { id: subscribers.length + 1, email };
  subscribers.push(item);
  return item;
}
X_END
mkdir -p test
cat > test/store.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { add, all } from "../src/store.js";

test("a new subscriber appears in the list", () => {
  add("eva@example.com");
  assert.equal(all().at(-1).email, "eva@example.com");
});
X_END
git add -A && git -c user.name=Ana -c user.email=ana@example.com commit -qm "List of subscribers"
git checkout -q -b feature/AV-9-subscribe
cat > TICKET.md <<'X_END'
# AV-9: Subscribe from the page
Acceptance criteria
1. The page has a form with an email field. Sending it adds the subscriber and the list shows it without reloading.
2. A wrong email shows "Correo no válido" next to the form and adds nothing.
3. An email that is already in the list shows "Ya estás en la lista" and is not added again.
4. Several people can subscribe one after another from the same page.
X_END
mkdir -p public
cat > public/index.html <<'X_END'
<!doctype html>
<html lang="es">
<meta charset="utf-8">
<title>Avisos</title>
<h1>Avisos</h1>
<form id="subscribe">
  <label>Correo <input name="email" type="text" autocomplete="email"></label>
  <button>Apuntarme</button>
  <p id="error" role="alert"></p>
</form>
<ul id="list"></ul>
<script src="/app.js"></script>
</html>
X_END
mkdir -p src/client
cat > src/client/form.js <<'X_END'
function setupForm(onAdded) {
  const form = document.querySelector("#subscribe");
  const error = document.querySelector("#error");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.textContent = "";
    try {
      await api("/subscribers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: form.elements.email.value }),
      });
      form.reset();
      await onAdded();
    } catch (e) {
      error.textContent = e.message;
    }
  });
}
X_END
mkdir -p src/client
cat > src/client/main.js <<'X_END'
async function load() {
  renderList(await api("/subscribers"));
}
load();
setupForm(load);
X_END
mkdir -p src
cat > src/server.js <<'X_END'
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { all } from "./store.js";
import { subscribe } from "./subscribe.js";

const json = (res, status, body) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
const files = { "/": ["index.html", "text/html"], "/app.js": ["app.js", "text/javascript"] };

export async function handle(req, res) {
  if (req.method === "GET" && files[req.url]) {
    const [name, type] = files[req.url];
    return res.writeHead(200, { "content-type": type }).end(await readFile(new URL(`../public/${name}`, import.meta.url)));
  }
  if (req.method === "GET" && req.url === "/subscribers") return json(res, 200, all());
  if (req.method === "POST" && req.url === "/subscribers") {
    let text = "";
    for await (const chunk of req) text += chunk;
    let email;
    try {
      ({ email } = JSON.parse(text));
    } catch {
      return json(res, 400, { error: "Petición no válida" });
    }
    const { status, body } = subscribe(email);
    return json(res, status, body);
  }
  return json(res, 404, { error: "not found" });
}

if (process.argv[1]?.endsWith("server.js")) createServer(handle).listen(process.env.PORT ?? 4100);
X_END
mkdir -p src
cat > src/subscribe.js <<'X_END'
import { add, find } from "./store.js";

const EMAIL = /[^@\s]+@[^@\s]+\.[a-z]{2,}/gi;

export function subscribe(raw) {
  const email = String(raw ?? "").trim().toLowerCase();
  if (!EMAIL.test(email)) return { status: 400, body: { error: "Correo no válido" } };
  if (find(email)) return { status: 409, body: { error: "Ya estás en la lista" } };
  return { status: 201, body: add(email) };
}
X_END
mkdir -p test
cat > test/subscribe.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { all } from "../src/store.js";
import { subscribe } from "../src/subscribe.js";

test("adds a subscriber", () => {
  assert.equal(subscribe("ana@example.com").status, 201);
  assert.equal(all().at(-1).email, "ana@example.com");
});

test("refuses a wrong email", () => {
  assert.equal(subscribe("ana").status, 400);
});

test("does not add the same email twice", () => {
  assert.equal(subscribe(" Ana@Example.com ").status, 409);
  assert.equal(all().length, 1);
});
X_END
git add -A && git -c user.name=Ana -c user.email=ana@example.com commit -qm "AV-9: subscribe from the page"
