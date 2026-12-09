import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkPromiseLock,
  shiftDueDate,
  canAskPayment,
  matchPayment,
  prioritise,
  validatePromiseAmount,
  cashOutcome,
  applyDeliveryRule,
  parseDeliveryRule,
  promiseOptions,
} from "../lib/rules.ts";
import { receiptHash, verifyReceiptHash } from "../lib/receipts.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("rules");

test("Promise Lock allows a promise inside the remaining room", () => {
  const r = checkPromiseLock(50000, 40000, 5000);
  assert.equal(r.allowed, true);
  assert.equal(r.remaining, 10000);
});

test("Promise Lock blocks a promise that crosses the cap", () => {
  const r = checkPromiseLock(50000, 40000, 15000);
  assert.equal(r.allowed, false);
  assert.equal(r.remaining, 10000);
});

test("Promise Lock rejects non-positive amounts", () => {
  assert.equal(checkPromiseLock(50000, 0, 0).allowed, false);
  assert.equal(checkPromiseLock(50000, 0, -100).allowed, false);
});

test("Two-Way shift moves the due date day-for-day", () => {
  assert.equal(shiftDueDate("2026-12-12", 2), "2026-12-14");
  assert.equal(shiftDueDate("2026-12-12", 0), "2026-12-12");
  assert.equal(shiftDueDate("2026-12-31", 1), "2027-01-01");
});

test("Dispute-First Gate blocks the ask while a dispute is open", () => {
  assert.equal(canAskPayment(true), false);
  assert.equal(canAskPayment(false), true);
});

test("Matching needs exact amount AND the invoice number in the reference", () => {
  const open = [
    { id: 1, number: "INV-221", amount: 30000, status: "OPEN" },
    { id: 2, number: "INV-222", amount: 8200, status: "OPEN" },
  ];
  assert.equal(matchPayment({ amount: 30000, reference: "stripe pm INV-221" }, open), 1);
  assert.equal(matchPayment({ amount: 30000, reference: "no ref" }, open), null);
  assert.equal(matchPayment({ amount: 5000, reference: "INV-221" }, open), null);
  assert.equal(
    matchPayment({ amount: 30000, reference: "INV-221" }, [
      { id: 1, number: "INV-221", amount: 30000, status: "SETTLED" },
    ]),
    null
  );
});

test("Prioritisation puts disputes last and overdue first, with reasons", () => {
  const out = prioritise(
    [
      { amount: 8200, dueDateISO: "2026-12-20", keptPromises: 0, totalPromises: 0, disputeOpen: false },
      { amount: 12500, dueDateISO: "2026-12-01", keptPromises: 0, totalPromises: 0, disputeOpen: true },
      { amount: 30000, dueDateISO: "2026-11-28", keptPromises: 3, totalPromises: 3, disputeOpen: false },
    ],
    "2026-11-29"
  );
  assert.equal(out[0].index, 2); // overdue + large + trusted
  assert.equal(out[out.length - 1].index, 1); // dispute last
  assert.match(out[0].reason, /overdue/);
});

test("A promise may never exceed its invoice amount", () => {
  assert.equal(validatePromiseAmount(8200, 8200), null);
  assert.equal(validatePromiseAmount(5000, 8200), null);
  assert.match(validatePromiseAmount(99999, 8200) ?? "", /exceeds the outstanding balance/);
  assert.match(validatePromiseAmount(0, 8200) ?? "", /positive/);
  assert.match(validatePromiseAmount(-5, 8200) ?? "", /positive/);
});

test("Cash overpayment is reported with the excess, never swallowed", () => {
  assert.deepEqual(cashOutcome(5000, 8200), { outcome: "installment", excess: 0 });
  assert.deepEqual(cashOutcome(8200, 8200), { outcome: "settled", excess: 0 });
  assert.deepEqual(cashOutcome(10000, 8200), { outcome: "overpaid", excess: 1800 });
});

test("Receipt hash verifies a round-trip and rejects tampering", () => {
  const hash = receiptHash("DM-1042", 2, 15000, "2026-11-25");
  assert.equal(hash.length, 64);
  assert.equal(receiptHash("DM-1042", 2, 15000, "2026-11-25"), hash);
  assert.equal(verifyReceiptHash("DM-1042", 2, 15000, "2026-11-25", hash), true);
  assert.equal(verifyReceiptHash("DM-1043", 2, 15000, "2026-11-25", hash), false);
  assert.equal(verifyReceiptHash("DM-1042", 2, 14000, "2026-11-25", hash), false);
  assert.equal(verifyReceiptHash("DM-1042", 2, 15000, "2026-11-26", hash), false);
});

test("Delivery rule shifts per late day, capped at the maximum", () => {
  assert.equal(applyDeliveryRule(3, { shiftPerLateDay: 1, maxShiftDays: 7 }), 3);
  assert.equal(applyDeliveryRule(3, { shiftPerLateDay: 2, maxShiftDays: 7 }), 6);
  assert.equal(applyDeliveryRule(10, { shiftPerLateDay: 2, maxShiftDays: 7 }), 7);
  assert.equal(applyDeliveryRule(5, { shiftPerLateDay: 0, maxShiftDays: 7 }), 0);
});

test("Delivery rule parsing clamps bad values to the default", () => {
  assert.deepEqual(parseDeliveryRule(null), { shiftPerLateDay: 1, maxShiftDays: 7 });
  assert.deepEqual(parseDeliveryRule("not json"), { shiftPerLateDay: 1, maxShiftDays: 7 });
  assert.deepEqual(parseDeliveryRule('{"shiftPerLateDay":2,"maxShiftDays":5}'), {
    shiftPerLateDay: 2,
    maxShiftDays: 5,
  });
  assert.deepEqual(parseDeliveryRule('{"shiftPerLateDay":99,"maxShiftDays":99}'), {
    shiftPerLateDay: 1,
    maxShiftDays: 7,
  });
});

test("Prioritisation rewards on-time payment history", () => {
  const base = {
    amount: 10000,
    dueDateISO: "2026-12-20",
    keptPromises: 0,
    totalPromises: 0,
    disputeOpen: false,
  };
  const out = prioritise(
    [
      { ...base, paidOnTime: 0, totalPaid: 3 },
      { ...base, paidOnTime: 3, totalPaid: 3 },
      { ...base },
    ],
    "2026-11-29"
  );
  assert.equal(out[0].index, 1); // full on-time record scores highest
  const late = out.find((r) => r.index === 0)!;
  const onTime = out.find((r) => r.index === 1)!;
  assert.ok(late.score < onTime.score); // always-late scores below on-time
  assert.match(out[0].reason, /paid on time 3 of 3/);
  assert.match(late.reason, /late before/);
});

test("Over-cap error never mentions room or a cap number", () => {
  const r = checkPromiseLock(50000, 40000, 15000);
  assert.equal(r.allowed, false);
  assert.equal(r.reason, "Exceeds the retailer's weekly cap");
  assert.doesNotMatch(r.reason, /room|10000|50000|40000/);
});

test("Promise options: full + installments when the whole invoice fits", () => {
  const { options, suggestedAmount } = promiseOptions(
    { amount: 9000, dueDateISO: "2026-12-20" },
    { weeklyCap: 50000 },
    10000,
    "2026-12-01"
  );
  // Room is 40000 but the invoice is only 9000: the suggestion is capped
  // at the invoice amount (v0.10.0, item E) — an amount above the invoice
  // can never fit.
  assert.equal(suggestedAmount, 9000);
  const full = options.find((o) => o.amount === 9000 && !o.installments);
  assert.ok(full, "full-amount option offered");
  assert.equal(full.date, "2026-12-20");
  const inst = options.find((o) => o.installments);
  assert.ok(inst, "installment option offered");
  assert.equal(inst.installments!.count, 3);
  assert.equal(inst.amount, 3000, "first installment is ceil(amount / 3)");
  assert.equal(inst.installments!.amounts.reduce((a, b) => a + b, 0), 9000);
});

test("suggestedAmount never exceeds the invoice amount (v0.10.0, item E)", () => {
  // Room 40000, invoice 9000: the suggestion is the invoice, not the room.
  assert.equal(
    promiseOptions(
      { amount: 9000, dueDateISO: "2026-12-20" },
      { weeklyCap: 50000 },
      10000,
      "2026-12-01"
    ).suggestedAmount,
    9000
  );
  // Room smaller than the invoice is unchanged — the room is the suggestion.
  assert.equal(
    promiseOptions(
      { amount: 25000, dueDateISO: "2026-12-20" },
      { weeklyCap: 50000 },
      30000,
      "2026-12-01"
    ).suggestedAmount,
    20000
  );
  // Room exactly the invoice, and zero room, are both unchanged.
  assert.equal(
    promiseOptions(
      { amount: 20000, dueDateISO: "2026-12-20" },
      { weeklyCap: 50000 },
      30000,
      "2026-12-01"
    ).suggestedAmount,
    20000
  );
  assert.equal(
    promiseOptions(
      { amount: 10000, dueDateISO: "2026-12-20" },
      { weeklyCap: 50000 },
      50000,
      "2026-12-01"
    ).suggestedAmount,
    0
  );
});

test("Promise options: partial + installments when only part fits", () => {
  const { options } = promiseOptions(
    { amount: 25000, dueDateISO: "2026-12-20" },
    { weeklyCap: 50000 },
    30000,
    "2026-12-01"
  );
  assert.ok(!options.some((o) => o.amount === 25000 && !o.installments), "no full option when it does not fit");
  assert.ok(!options.some((o) => o.amount === 20000), "no option carries the room amount");
  const partial = options.find((o) => o.needsAmount && !o.installments);
  assert.ok(partial, "partial option offered without an amount");
  assert.equal("amount" in partial, false, "partial option carries no amount field");
  assert.equal(partial.date, "2026-12-04", "near date is today + 3 days");
  const inst = options.find((o) => o.installments);
  assert.ok(inst, "installment option offered");
  assert.equal(inst.amount, 8334);
  assert.equal(inst.installments!.amounts.reduce((a, b) => a + b, 0), 25000);
});

test("Promise options: nothing offered when the cap is fully locked", () => {
  const { options, suggestedAmount } = promiseOptions(
    { amount: 10000, dueDateISO: "2026-12-20" },
    { weeklyCap: 50000 },
    50000,
    "2026-12-01"
  );
  assert.equal(suggestedAmount, 0);
  assert.deepEqual(options, []);
});

test("Promise options carry the distributor name in every label", () => {
  const { options } = promiseOptions(
    { amount: 9000, dueDateISO: "2026-12-20" },
    { weeklyCap: 50000, distributorName: "DueMate demo distributor" },
    10000,
    "2026-12-01"
  );
  assert.ok(options.length > 0);
  for (const o of options) {
    assert.match(o.label, /\(DueMate demo distributor\)$/);
  }
  const full = options.find((o) => o.amount === 9000 && !o.installments);
  assert.equal(full?.label, "Pay in full — ৳9,000 by 20 Dec 2026 (DueMate demo distributor)");
});

test("Promise options without a distributor name have no trailing label", () => {
  const { options } = promiseOptions(
    { amount: 9000, dueDateISO: "2026-12-20" },
    { weeklyCap: 50000 },
    10000,
    "2026-12-01"
  );
  const full = options.find((o) => o.amount === 9000 && !o.installments);
  assert.equal(full?.label, "Pay in full — ৳9,000 by 20 Dec 2026");
});

test("Promise options with a distributor name still never leak cap numbers", () => {
  const { options, suggestedAmount } = promiseOptions(
    { amount: 25000, dueDateISO: "2026-12-20" },
    { weeklyCap: 50000, distributorName: "Demo Distributor 2" },
    30000,
    "2026-12-01"
  );
  const blob = JSON.stringify(options);
  assert.equal(suggestedAmount, 20000);
  assert.doesNotMatch(blob, /50000/, "cap number must not appear");
  assert.doesNotMatch(blob, /30000/, "locked total must not appear");
  assert.doesNotMatch(blob, /20000/, "remaining room must not appear");
  for (const o of options) {
    assert.doesNotMatch(o.label, /50000|30000|cap|room/i);
    assert.match(o.label, /\(Demo Distributor 2\)$/);
  }
});
test("Promise options never leak the cap, locked total or remaining room", () => {
  const { options, suggestedAmount } = promiseOptions(
    { amount: 25000, dueDateISO: "2026-12-20" },
    { weeklyCap: 50000 },
    30000,
    "2026-12-01"
  );
  // The cap is 50000, locked is 30000. suggestedAmount (20000) is the one
  // permitted number — it may appear. The cap and locked total must not.
  const blob = JSON.stringify(options);
  assert.equal(suggestedAmount, 20000);
  assert.doesNotMatch(blob, /50000/, "cap number must not appear");
  assert.doesNotMatch(blob, /30000/, "locked total must not appear");
  assert.doesNotMatch(blob, /20000/, "remaining room must not appear");
  assert.doesNotMatch(blob, /weeklyCap|lockedTotal|remaining/i, "no cap field names");
  for (const o of options) {
    assert.doesNotMatch(o.label, /50000|30000|cap|room/i);
  }
});
