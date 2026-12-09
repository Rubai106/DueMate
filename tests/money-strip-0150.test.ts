// v0.15.0, Batch 4, audit J-P1-01 — the Overview becomes the
// operational money strip: one centred strip, each figure defined
// once, one chart only, no pilot card, disputed money never mixed
// into "outstanding to chase".
//
// Definitions pinned here (J-P1-01 acceptance criteria):
// - Outstanding = remaining on OPEN invoices (non-settled,
//   non-disputed) — the money to chase. Disputed money is shown
//   separately and never inside this figure.
// - Overdue = remaining on OPEN invoices past their due date.
// - Disputed = remaining on DISPUTED invoices ("no ask").
// - Promised = LOCKED total, with the earliest LOCKED promised date.
// - Collected = matched payments only, simulated ones excluded.
// - Attention = distinct shops with at least one overdue OPEN
//   invoice that has NO locked promise on that invoice. A shop
//   whose overdue invoice is covered by a locked promise is being
//   handled, not attention; a disputed invoice never counts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { computeMoneyStrip } from "../lib/money-strip.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("money_strip_0150");

const TODAY = "2026-12-04";

type Inv = { id: number; shop_id: number; number: string; amount: number; due_date: string; status: string };
type Pay = { invoice_id: number | null; shop_id: number | null; amount: number; source: string; matched: number };
type Prom = { invoice_id: number; amount: number; promised_date: string; status: string };

const open = (id: number, shop: number, amount: number, due: string): Inv =>
  ({ id, shop_id: shop, number: `INV-${id}`, amount, due_date: due, status: "OPEN" });
const disputedInv = (id: number, shop: number, amount: number, due: string): Inv =>
  ({ id, shop_id: shop, number: `INV-${id}`, amount, due_date: due, status: "DISPUTED" });
const settled = (id: number, shop: number, amount: number, due: string): Inv =>
  ({ id, shop_id: shop, number: `INV-${id}`, amount, due_date: due, status: "SETTLED" });
const cash = (invoice: number, amount: number, matched = 1): Pay =>
  ({ invoice_id: invoice, shop_id: null, amount, source: "CASH", matched });
const locked = (invoice: number, amount: number, date: string): Prom =>
  ({ invoice_id: invoice, amount, promised_date: date, status: "LOCKED" });
const kept = (invoice: number, amount: number, date: string): Prom =>
  ({ invoice_id: invoice, amount, promised_date: date, status: "KEPT" });

test("Disputed is an amount, and outstanding excludes it", () => {
  const strip = computeMoneyStrip(
    [open(1, 1, 5000, "2026-12-10"), disputedInv(2, 2, 10000, "2026-11-20")],
    [], [], TODAY
  );
  assert.equal(strip.disputed, 10000, "disputed is the money under dispute, not a count");
  assert.equal(strip.outstanding, 5000, "outstanding must not include disputed money");
  assert.equal(strip.overdue, 0, "the disputed invoice is past due but must not count as overdue-to-chase");
});

test("Disputed-only ledger: nothing to chase", () => {
  const strip = computeMoneyStrip([disputedInv(2, 2, 10000, "2026-11-20")], [], [], TODAY);
  assert.equal(strip.outstanding, 0);
  assert.equal(strip.disputed, 10000);
  assert.equal(strip.attention, 0, "a disputed invoice never counts as attention");
});

test("Overdue counts only OPEN invoices past their due date", () => {
  const strip = computeMoneyStrip(
    [open(1, 1, 3000, "2026-12-03"), open(2, 2, 7000, "2026-12-05"), settled(3, 3, 9000, "2026-11-01")],
    [], [], TODAY
  );
  assert.equal(strip.overdue, 3000);
  assert.equal(strip.outstanding, 10000, "settled invoice contributes nothing");
});

test("Promised is the LOCKED total with the earliest LOCKED date", () => {
  const strip = computeMoneyStrip(
    [open(1, 1, 5000, "2026-12-10")],
    [],
    [locked(1, 2000, "2026-12-20"), locked(1, 1000, "2026-12-13"), kept(1, 4000, "2026-12-05")],
    TODAY
  );
  assert.equal(strip.promised, 3000, "only LOCKED promises count");
  assert.equal(strip.promisedEarliest, "2026-12-13", "earliest LOCKED date, not the kept one");
});

test("Promised with no locked promise: zero and no date", () => {
  const strip = computeMoneyStrip([open(1, 1, 5000, "2026-12-10")], [], [kept(1, 4000, "2026-12-05")], TODAY);
  assert.equal(strip.promised, 0);
  assert.equal(strip.promisedEarliest, null);
});

test("Attention: overdue, no promise on that invoice, no dispute", () => {
  const strip = computeMoneyStrip(
    [
      open(1, 1, 3000, "2026-12-03"), // shop 1: overdue, no promise -> attention
      open(2, 2, 3000, "2026-12-03"), // shop 2: overdue but locked -> handled
      open(3, 2, 3000, "2026-12-03"), // shop 2 again: overdue, no promise -> attention
      open(4, 3, 3000, "2026-12-20"), // shop 3: not overdue
      disputedInv(5, 4, 3000, "2026-11-01"), // shop 4: disputed only
    ],
    [],
    [locked(2, 1000, "2026-12-10")],
    TODAY
  );
  assert.equal(strip.attention, 2, "shops 1 and 2; shop 2 counts once despite two qualifying invoices");
});

test("Collected: matched real payments only", () => {
  const strip = computeMoneyStrip(
    [open(1, 1, 10000, "2026-12-10")],
    [
      cash(1, 2000, 1),
      { invoice_id: 1, shop_id: null, amount: 5000, source: "STRIPE", matched: 1 }, // seeded fixture, not real
      { invoice_id: 1, shop_id: null, amount: 5000, source: "STRIPE_SIM", matched: 1 }, // simulated, not real
      cash(1, 7000, 0), // unmatched, not collected
    ],
    [],
    TODAY
  );
  assert.equal(strip.collected, 2000);
});

test("Partial matched payment reduces the remaining balance", () => {
  const strip = computeMoneyStrip([open(1, 1, 10000, "2026-12-10")], [cash(1, 4000, 1)], [], TODAY);
  assert.equal(strip.outstanding, 6000);
  assert.equal(strip.collected, 4000);
});

test("Outstanding + disputed = everything still owed on non-settled invoices", () => {
  const strip = computeMoneyStrip(
    [open(1, 1, 5000, "2026-12-10"), disputedInv(2, 2, 10000, "2026-11-20"), settled(3, 3, 9000, "2026-11-01")],
    [], [], TODAY
  );
  assert.equal(strip.outstanding + strip.disputed, 15000, "the split must lose no money");
});
