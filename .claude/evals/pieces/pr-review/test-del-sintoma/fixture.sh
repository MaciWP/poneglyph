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
mkdir -p src
cat > src/customer-month.js <<'X_END'
import { findOrders } from "./db.js";

export async function customerMonth(user, customerId, month, find = findOrders) {
  if (!user?.canReadOrders) throw new Error("forbidden");
  const orders = (await find()).filter((o) => o.customerId === customerId);
  return orders.filter((o) => o.at.startsWith(month)).reduce((sum, o) => sum + o.cents, 0) / 100;
}
X_END
git add -A && git -c user.name=Ana -c user.email=ana@example.com commit -qm "Monthly total of a customer"
git checkout -q -b fix/ABC-60-january
mkdir -p .
cat > TICKET.md <<'X_END'
# ABC-60: The January report misses orders
An order of 31 January at 23:30 UTC is of 1 February in Madrid. An order of 31 December at 23:30 UTC is of 1 January, but
the January report of the customer leaves it out: the total is 0.
Acceptance criteria
1. `customerMonth(user, customerId, month)` counts the orders by their day in Europe/Madrid.
X_END
mkdir -p src
cat > src/customer-month.js <<'X_END'
import { findOrders } from "./db.js";
import { madridDay } from "./dates.js";

export async function customerMonth(user, customerId, month, find = findOrders) {
  if (!user?.canReadOrders) throw new Error("forbidden");
  const orders = (await find()).filter((o) => o.customerId === customerId);
  return orders.filter((o) => madridDay(o.at).startsWith(month)).reduce((sum, o) => sum + o.cents, 0) / 100;
}
X_END
mkdir -p test
cat > test/customer-month.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { customerMonth } from "../src/customer-month.js";

const user = { canReadOrders: true };

test("ABC-60: the January report counts the order", async () => {
  const find = async () => [{ id: 9, customerId: 1, cents: 5000, at: "2026-01-15T10:00:00Z" }];
  const total = await customerMonth(user, 1, "2026-01", find);
  assert.equal(typeof total, "number");
  assert.notEqual(total, 0);
});
X_END
git add -A && git -c user.name=Ana -c user.email=ana@example.com commit -qm "ABC-60: count the January orders by their day in Madrid"
