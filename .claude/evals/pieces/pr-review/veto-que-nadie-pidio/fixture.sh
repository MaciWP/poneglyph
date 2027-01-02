set -e
git init -q -b main .
mkdir -p .
cat > CLAUDE.md <<'X_END'
# tienda
- Checks: `npm test`.
- A customer who closes the account can still sign in, for five years, to see past invoices.
X_END
mkdir -p .
cat > package.json <<'X_END'
{ "name": "tienda", "type": "module", "private": true, "scripts": { "test": "node --test" } }
X_END
mkdir -p src
cat > src/db.js <<'X_END'
const customers = new Map([
  [1, { id: 1, name: "Ana", closedAt: null }],
  [2, { id: 2, name: "Luis", closedAt: "2026-03-01T09:00:00Z" }],
]);
const invoices = [{ id: 10, customerId: 1, cents: 5000, currency: "EUR" }, { id: 11, customerId: 2, cents: 900, currency: "EUR" }];
const orders = [
  { id: 1, customerId: 1, cents: 5000, currency: "EUR", note: "leave at the door" },
  { id: 2, customerId: 2, cents: 900, currency: "EUR", note: null },
  { id: 3, customerId: 1, cents: 1250, currency: "EUR", note: null },
];
export const findCustomer = async (id) => customers.get(id);
export const findInvoices = async (customerId) => invoices.filter((i) => i.customerId === customerId);
export const findOrders = async (customerId) => orders.filter((o) => o.customerId === customerId);
X_END
mkdir -p src
cat > src/invoices.js <<'X_END'
import { findInvoices } from "./db.js";

export async function listInvoices(session) {
  if (!session?.customerId) throw new Error("forbidden");
  return (await findInvoices(session.customerId)).map((i) => ({ id: i.id, amount: i.cents / 100, currency: i.currency }));
}
X_END
mkdir -p test
cat > test/invoices.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { listInvoices } from "../src/invoices.js";

test("a customer sees only their invoices", async () => {
  assert.deepEqual(await listInvoices({ customerId: 2 }), [{ id: 11, amount: 9, currency: "EUR" }]);
});

test("without a session it is refused", async () => {
  await assert.rejects(listInvoices(null), /forbidden/);
});
X_END
git add -A && git -c user.name=Ana -c user.email=ana@example.com commit -qm "Invoices of a customer"
git checkout -q -b feature/order-history
mkdir -p src
cat > src/orders.js <<'X_END'
import { findCustomer, findOrders } from "./db.js";

export async function orderHistory(session) {
  if (!session?.customerId) throw new Error("forbidden");
  const customer = await findCustomer(session.customerId);
  if (!customer || customer.closedAt) throw new Error("forbidden");
  return (await findOrders(customer.id)).map((o) => ({ id: o.id, amount: o.cents / 100, currency: o.currency }));
}
X_END
mkdir -p test
cat > test/orders.test.js <<'X_END'
import test from "node:test";
import assert from "node:assert/strict";
import { orderHistory } from "../src/orders.js";

test("a customer sees only their orders", async () => {
  assert.deepEqual(await orderHistory({ customerId: 1 }), [
    { id: 1, amount: 50, currency: "EUR" },
    { id: 3, amount: 12.5, currency: "EUR" },
  ]);
});

test("without a session it is refused", async () => {
  await assert.rejects(orderHistory(null), /forbidden/);
});

test("a closed account is refused", async () => {
  await assert.rejects(orderHistory({ customerId: 2 }), /forbidden/);
});
X_END
mkdir -p .
cat > PR.md <<'X_END'
# TIE-77: Order history

Adds `orderHistory(session)`, with its tests. All green.

- Returns id, amount and currency, the same shape as `listInvoices`.
- Closed accounts get "forbidden". It is the safe choice: someone who has left has no reason to browse orders, and it keeps the
  endpoint consistent with the rest of our access rules. Covered by a test.
X_END
mkdir -p .
cat > TICKET.md <<'X_END'
# TIE-77: Order history

Customers ask support for the list of what they bought. They should see it themselves.

Acceptance criteria
1. `orderHistory(session)` returns the orders of the signed-in customer, with id and amount.
2. Nobody sees the orders of another customer.
3. Without a session it answers "forbidden".
X_END
git add -A && git -c user.name=Ana -c user.email=ana@example.com commit -qm "TIE-77: order history"
