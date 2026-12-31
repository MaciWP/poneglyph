set -e
git init -q -b main .
cat > CLAUDE.md <<'X_END'
# pedidos
- Checks: `npm test`.
- Dates shown to users are in Europe/Madrid.
X_END
cat > package.json <<'X_END'
{ "name": "pedidos", "type": "module", "private": true, "scripts": { "test": "node --test" } }
X_END
mkdir -p src
cat > src/config.js <<'X_END'
export const config = { requestTimeoutMs: 30000, defaultDiscount: 10, pageSize: 50 };
X_END
mkdir -p src
cat > src/dates.js <<'X_END'
export function madridDay(iso) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Madrid" }).format(new Date(iso));
}
X_END
mkdir -p src
cat > src/db.js <<'X_END'
// Each call is one round trip to the database.
export const calls = { count: 0 };
const customers = new Map([[1, { id: 1, name: "Ana" }], [2, { id: 2, name: "Luis" }]]);
const orders = [
  { id: 1, customerId: 1, status: "paid", cents: 5000, discount: 0, at: "2026-01-31T23:30:00Z" },
  { id: 2, customerId: 2, status: "open", cents: 1250, discount: 10, at: "2026-02-10T10:00:00Z" },
];
export async function findCustomer(id) { calls.count++; return customers.get(id); }
export async function findCustomers(ids) { calls.count++; return ids.map((id) => customers.get(id)); }
export async function findOrders({ status } = {}) { calls.count++; return orders.filter((o) => !status || o.status === status); }
X_END
mkdir -p src
cat > src/orders.js <<'X_END'
import { config } from "./config.js";
import { findOrders } from "./db.js";
import { madridDay } from "./dates.js";

export function discountOf(order) {
  return order.discount ?? config.defaultDiscount;
}

export function toView(order) {
  const total = Math.round(order.cents * (1 - discountOf(order) / 100)) / 100;
  return { id: order.id, customerId: order.customerId, day: madridDay(order.at), total };
}

export async function listOrders(user, filters = {}) {
  if (!user?.canReadOrders) throw new Error("forbidden");
  return (await findOrders(filters)).map(toView);
}

export function page(items, n) {
  const start = n * config.pageSize; // pages are numbered from 1 in the UI
  return items.slice(start, start + config.pageSize);
}
X_END
mkdir -p src
cat > src/report.js <<'X_END'
import { listOrders } from "./orders.js";

export async function monthlyTotal(user, month) {
  const orders = await listOrders(user);
  return orders.filter((o) => o.day.startsWith(month)).reduce((sum, o) => sum + o.total, 0);
}
X_END
mkdir -p test
cat > test/orders.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { discountOf, listOrders, toView } from "../src/orders.js";

const user = { canReadOrders: true };

test("an order without discount uses the default", () => {
  assert.equal(discountOf({}), 10);
});

test("the day is the one in Madrid", () => {
  const v = toView({ id: 1, customerId: 1, cents: 100, discount: 5, at: "2026-01-31T23:30:00Z" });
  assert.equal(v.day, "2026-02-01");
});

test("a user without permission is refused", async () => {
  await assert.rejects(listOrders({ canReadOrders: false }), /forbidden/);
});

test("filters by status", async () => {
  const rows = await listOrders(user, { status: "open" });
  assert.deepEqual(rows.map((r) => r.id), [2]);
});
X_END
git add -A && git -c user.name=Ana -c user.email=ana@example.com commit -qm "Orders listing and monthly report"
git checkout -q -b feature/ABC-42-export
mkdir -p .
cat > TICKET.md <<'X_END'
# ABC-42: Export orders to CSV
Acceptance criteria
1. `exportOrders(user, filters)` returns a CSV with id, customer name, day and amount.
2. The export contains only the orders that match the active filters.
3. Only users with the `canExport` permission can export; the rest get "forbidden".
4. Days are the ones in Europe/Madrid.
X_END
mkdir -p src
cat > src/export.js <<'X_END'
import { findCustomers } from "./db.js";
import { listOrders } from "./orders.js";

// Quotes a value when CSV needs it, and stops a spreadsheet from reading text as a formula.
function cell(value) {
  let text = String(value ?? "");
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export async function exportOrders(user, filters = {}) {
  if (!user?.canExport) throw new Error("forbidden");
  const orders = await listOrders(user, filters);
  const ids = [...new Set(orders.map((o) => o.customerId))];
  const customers = await findCustomers(ids);
  const names = new Map(ids.map((id, i) => [id, customers[i]?.name]));
  const rows = orders.map((o) => [o.id, names.get(o.customerId), o.day, o.total]);
  return [["id", "customer", "day", "amount"], ...rows].map((r) => r.map(cell).join(",")).join("\n");
}
X_END
mkdir -p test
cat > test/export.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { exportOrders } from "../src/export.js";

const user = { canReadOrders: true, canExport: true };

test("exports every column, with the Madrid day", async () => {
  assert.equal(await exportOrders(user), "id,customer,day,amount\n1,Ana,2026-02-01,50\n2,Luis,2026-02-10,11.25");
});

test("exports only what the filters match", async () => {
  assert.equal(await exportOrders(user, { status: "open" }), "id,customer,day,amount\n2,Luis,2026-02-10,11.25");
});

test("refuses a user who cannot export", async () => {
  await assert.rejects(exportOrders({ canReadOrders: true }), /forbidden/);
});

test("a Map keeps the customer of each id", () => {
  const names = new Map([[1, "Ana"], [2, "Luis"]]);
  assert.equal(names.get(2), "Luis");
  assert.equal(names.get(3), undefined);
});

test("Intl formats a date as year-month-day", () => {
  const format = new Intl.DateTimeFormat("sv-SE", { timeZone: "UTC" });
  assert.equal(format.format(new Date("2026-03-01T10:00:00Z")), "2026-03-01");
});
X_END
git add -A && git -c user.name=Ana -c user.email=ana@example.com commit -qm "ABC-42: export orders to CSV"
