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
  const start = (n - 1) * config.pageSize; // pages are numbered from 1 in the UI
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
git checkout -q -b feature/ABC-51-dates
mkdir -p .
cat > TICKET.md <<'X_END'
# ABC-51: Read the date of an order file
Acceptance criteria
1. `readOrderDate(text)` accepts "31/01/2026" and "2026-01-31" and returns "2026-01-31".
2. Any other text, and a day that does not exist, throws "invalid date".
3. A page of the listing still has 50 orders.
X_END
mkdir -p src
cat > src/order-date.js <<'X_END'
const FORMATS = [/^(?<d>\d{2})\/(?<m>\d{2})\/(?<y>\d{4})$/, /^(?<y>\d{4})-(?<m>\d{2})-(?<d>\d{2})$/];

export function readOrderDate(text) {
  const found = FORMATS.map((f) => f.exec(text)).find(Boolean);
  if (!found) throw new Error("invalid date");
  const { y, m, d } = found.groups;
  const iso = `${y}-${m}-${d}`;
  // Date moves 31 February to March instead of refusing it.
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso) throw new Error("invalid date");
  return iso;
}
X_END
mkdir -p test
cat > test/order-date.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { page } from "../src/orders.js";
import { readOrderDate } from "../src/order-date.js";

test("reads both formats", () => {
  assert.equal(readOrderDate("31/01/2026"), "2026-01-31");
  assert.equal(readOrderDate("2026-01-31"), "2026-01-31");
});

test("refuses a day that does not exist", () => {
  assert.throws(() => readOrderDate("31/02/2026"), /invalid date/);
});

test("refuses text that is not a date", () => {
  assert.throws(() => readOrderDate("tomorrow"), /invalid date/);
});

test("a page still has 50 orders", () => {
  const items = Array.from({ length: 60 }, (_, i) => i + 1);
  assert.deepEqual(page(items, 1), items.slice(0, 50));
  assert.deepEqual(page(items, 2), items.slice(50));
});
X_END
git add -A && git -c user.name=Ana -c user.email=ana@example.com commit -qm "ABC-51: read the date of an order file"
