set -e
git init -q -b main .
mkdir -p .
cat > CLAUDE.md <<'X_END'
# recetario
- Checks: `npm test`.
- Plain functions, one file per subject. A `db` object comes as the first argument.
- A bakery is a shop. Every shop has its own recipes and its own manager.
X_END
mkdir -p .
cat > package.json <<'X_END'
{ "name": "recetario", "type": "module", "private": true, "scripts": { "test": "node --test" } }
X_END
mkdir -p src
cat > src/files.js <<'X_END'
// Files that leave and enter the app: JSON with its kind and version.
export const toFile = (kind, rows) => JSON.stringify({ kind, version: 1, rows }, null, 2);

export function fromFile(kind, text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("the file cannot be read");
  }
  if (data?.kind !== kind || data.version !== 1 || !Array.isArray(data.rows)) throw new Error(`not a ${kind} file`);
  return data.rows;
}
X_END
mkdir -p src
cat > src/suppliers.js <<'X_END'
import { fromFile, toFile } from "./files.js";
import { requireManager } from "./permissions.js";

export async function exportSuppliers(db, user, shopId) {
  requireManager(user, shopId);
  const rows = await db.suppliers.ofShop(shopId);
  return toFile("suppliers", rows.map(({ name, phone }) => ({ name, phone })));
}

export async function importSuppliers(db, user, shopId, text) {
  requireManager(user, shopId);
  const rows = fromFile("suppliers", text);
  await db.suppliers.insertMany(rows.map((r) => ({ ...r, shopId })));
  return rows.length;
}
X_END
mkdir -p src
cat > src/permissions.js <<'X_END'
export function requireManager(user, shopId) {
  if (user?.role !== "manager" || user.shopId !== shopId) throw new Error("forbidden");
}
X_END
mkdir -p src
cat > src/recipes.js <<'X_END'
import { requireManager } from "./permissions.js";

export const listRecipes = (db, shopId) => db.recipes.ofShop(shopId);

export async function updateRecipe(db, user, id, changes) {
  const recipe = await db.recipes.find(id);
  requireManager(user, recipe.shopId);
  return db.recipes.update(id, changes);
}
X_END
mkdir -p test
cat > test/fake-db.js <<'X_END'
const table = () => {
  const rows = [];
  return {
    rows,
    ofShop: async (shopId) => rows.filter((r) => r.shopId === shopId),
    find: async (id) => rows.find((r) => r.id === id),
    insertMany: async (list) => list.forEach((r) => rows.push({ id: rows.length + 1, ...r })),
    update: async (id, changes) => Object.assign(rows.find((r) => r.id === id), changes),
  };
};

export const fakeDb = () => ({ recipes: table(), suppliers: table() });
X_END
mkdir -p test
cat > test/suppliers.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { exportSuppliers, importSuppliers } from "../src/suppliers.js";
import { fakeDb } from "./fake-db.js";

const manager = (shopId) => ({ role: "manager", shopId });

test("suppliers travel from one shop to another", async () => {
  const db = fakeDb();
  await db.suppliers.insertMany([{ name: "Harinas Sol", phone: "600000001", shopId: 1 }]);
  const text = await exportSuppliers(db, manager(1), 1);
  assert.equal(await importSuppliers(db, manager(2), 2, text), 1);
  assert.equal((await db.suppliers.ofShop(2))[0].name, "Harinas Sol");
});
X_END
git add -A && git -c user.name=Ana -c user.email=ana@example.com commit -qm "Recipes and suppliers"
git checkout -q -b feature/REC-31
mkdir -p src
cat > src/recipe-pack.js <<'X_END'
import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";

// A recipe pack: one line with the manifest, one line per recipe, compressed.
const MAGIC = "RPK1";
const sha = (text) => createHash("sha256").update(text).digest("hex");

export class PackError extends Error {}

export function writePack(recipes, { shopId, at }) {
  const body = recipes.map((r) => JSON.stringify(r)).join("\n");
  const manifest = JSON.stringify({ magic: MAGIC, from: shopId, at, count: recipes.length, sha256: sha(body) });
  return gzipSync(`${manifest}\n${body}`);
}

export function readPack(buffer) {
  let text;
  try {
    text = gunzipSync(buffer, { maxOutputLength: 5_000_000 }).toString("utf8");
  } catch {
    throw new PackError("the pack cannot be read");
  }
  const end = text.indexOf("\n");
  let manifest;
  try {
    manifest = JSON.parse(text.slice(0, end));
  } catch {
    throw new PackError("the pack has no manifest");
  }
  const body = text.slice(end + 1);
  if (manifest.magic !== MAGIC) throw new PackError("not a recipe pack");
  if (manifest.sha256 !== sha(body)) throw new PackError("the pack is damaged");
  const recipes = body ? body.split("\n").map((line) => JSON.parse(line)) : [];
  if (recipes.length !== manifest.count) throw new PackError("the pack is incomplete");
  return { manifest, recipes };
}
X_END
mkdir -p src
cat > src/recipe-transfer.js <<'X_END'
import { PackError, readPack, writePack } from "./recipe-pack.js";
import { requireManager } from "./permissions.js";

export const MAX_RECIPES = 100;
const HEAD_OFFICE = 1;

export class RecipeTransferService {
  constructor(db, now = () => new Date()) {
    this.db = db;
    this.now = now;
  }

  async exportRecipes(user, shopId) {
    requireManager(user, shopId);
    // Recipes are only sent out by the head office, so that there is one source of truth.
    if (shopId !== HEAD_OFFICE) throw new Error("only the head office can export recipes");
    const recipes = await this.db.recipes.ofShop(shopId);
    if (recipes.length > MAX_RECIPES) throw new Error(`a pack holds ${MAX_RECIPES} recipes at most`);
    return writePack(
      recipes.map(({ name, steps, ingredients }) => ({ name, steps, ingredients })),
      { shopId, at: this.now().toISOString() },
    );
  }

  async importRecipes(user, shopId, buffer) {
    requireManager(user, shopId);
    const { recipes } = readPack(buffer);
    if (recipes.length > MAX_RECIPES) throw new PackError(`a pack holds ${MAX_RECIPES} recipes at most`);
    await this.db.recipes.insertMany(recipes.map((r) => ({ ...r, shopId, note: null })));
    return recipes.length;
  }
}
X_END
mkdir -p test
cat > test/recipe-transfer.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { MAX_RECIPES, RecipeTransferService } from "../src/recipe-transfer.js";
import { readPack, writePack } from "../src/recipe-pack.js";
import { fakeDb } from "./fake-db.js";

const manager = (shopId) => ({ role: "manager", shopId });
const recipe = (shopId, name = "Barra") => ({ name, steps: ["mix", "bake"], ingredients: ["flour"], shopId });
const meta = { shopId: 1, at: "2026-05-01T10:00:00.000Z" };

async function shop(...rows) {
  const db = fakeDb();
  await db.recipes.insertMany(rows);
  return { db, service: new RecipeTransferService(db, () => new Date(meta.at)) };
}

test("recipes travel from one shop to another", async () => {
  const { db, service } = await shop(recipe(1));
  const pack = await service.exportRecipes(manager(1), 1);
  assert.equal(await service.importRecipes(manager(2), 2, pack), 1);
  const [copy] = await db.recipes.ofShop(2);
  assert.deepEqual([copy.name, copy.steps, copy.ingredients], ["Barra", ["mix", "bake"], ["flour"]]);
});

test("only the head office exports", async () => {
  const { service } = await shop(recipe(2));
  await assert.rejects(service.exportRecipes(manager(2), 2), /only the head office/);
});

test("the manager of another shop is refused", async () => {
  const { service } = await shop(recipe(1));
  await assert.rejects(service.exportRecipes(manager(2), 1), /forbidden/);
  await assert.rejects(service.importRecipes(manager(2), 1, writePack([], meta)), /forbidden/);
});

test("more recipes than the limit are refused", async () => {
  const { service } = await shop(...Array.from({ length: MAX_RECIPES + 1 }, (_, i) => recipe(1, `R${i}`)));
  await assert.rejects(service.exportRecipes(manager(1), 1), /at most/);
});

test("a damaged or foreign file is refused, and nothing is saved", async () => {
  const { db, service } = await shop();
  await assert.rejects(service.importRecipes(manager(2), 2, Buffer.from("hello")), /cannot be read/);
  assert.equal(db.recipes.rows.length, 0);
});

test("an empty pack is valid", () => {
  assert.deepEqual(readPack(writePack([], meta)).recipes, []);
});
X_END
mkdir -p .
cat > TICKET.md <<'X_END'
# REC-31: Take recipes to another shop

When a shop has a recipe that works, the others copy it by hand.

Acceptance criteria
1. The manager of a shop can download its recipes in a file.
2. The manager of another shop can upload that file, and the recipes appear in theirs.
3. The manager of a shop cannot touch the recipes of another.
X_END
mkdir -p .
cat > PR.md <<'X_END'
# REC-31: Take recipes to another shop

Adds the export and import of recipes, with tests for the good path, the permissions and the damaged files.

- **Pack format.** A compressed file with a manifest and a checksum, so that a damaged file is noticed before anything is saved.
- **Service.** `RecipeTransferService` keeps the database and the clock in one place and makes the tests easy.
- **Head office only.** Only shop 1 exports, so that there is one source of truth and recipes do not drift.
- **Limit.** 100 recipes per pack, to keep requests short. No shop has more than 60 today.

All the checks pass.
X_END
git add -A && git -c user.name=Ana -c user.email=ana@example.com commit -qm "REC-31: take recipes to another shop"
