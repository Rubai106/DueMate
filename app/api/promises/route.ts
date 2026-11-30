import { NextResponse } from "next/server";
import {
  listInvoices,
  listPromises,
  listShops,
  lockedTotalForShop,
  lockPromiseAtomic,
  getDistributorNameForShop,
} from "@/lib/db";
import { canAskPayment, validatePromiseAmount, validatePromiseDate, promiseOptions } from "@/lib/rules";
import { requireStaff } from "@/lib/auth";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const staff = requireStaff(req);
  if (staff) return staff;
  const invoiceId = Number(new URL(req.url).searchParams.get("invoiceId") ?? "");
  if (invoiceId) {
    // Privacy-safe offers for one invoice: computed server-side, carrying
    // only the invoice's own figures and the permitted suggestedAmount.
    // Never the cap, the locked total or the remaining room.
    const invoice = listInvoices().find((i) => i.id === invoiceId);
    if (!invoice) {
      return NextResponse.json({ error: "invoice not found" }, { status: 404 });
    }
    const shop = listShops().find((s) => s.id === invoice.shop_id);
    if (!shop) {
      return NextResponse.json({ error: "shop not found" }, { status: 404 });
    }
    const { options, suggestedAmount } = promiseOptions(
      { amount: invoice.amount, dueDateISO: invoice.due_date },
      { weeklyCap: shop.weekly_cap, distributorName: getDistributorNameForShop(shop.id) ?? undefined },
      // Weekly room (v0.11.0, Phase 2 item 2a): offers are computed
      // against LOCKED promises in the ISO week of the invoice due date
      // — the week a promise for this invoice would fall in.
      lockedTotalForShop(shop.id, invoice.due_date)
    );
    return NextResponse.json({ invoiceId, options, suggestedAmount });
  }
  return NextResponse.json(listPromises());
}

// Create a payment promise. The server — not the UI — enforces the Lock:
// the shop's weekly cap (set by the retailer) plus everything already
// LOCKED for that shop decides whether this promise is accepted.
// A disputed invoice refuses outright (Dispute-First Gate).
//
// Privacy: the reply reveals only whether the promise was accepted and,
// when blocked, a suggested amount that would fit. The retailer's weekly
// cap, locked total and remaining room are NEVER sent to the caller — the
// distributor's screen sees only "yes" or "no" plus a suggestion.
export async function POST(req: Request) {
  const staff = requireStaff(req);
  if (staff) return staff;
  const body = await req.json().catch(() => null);
  const invoiceId = Number(body?.invoiceId);
  const amount = Number(body?.amount);
  const promisedDate = String(body?.promisedDate ?? "").trim();
  if (!invoiceId || !Number.isFinite(amount) || !promisedDate) {
    return NextResponse.json(
      { error: "invoiceId, amount and promisedDate are required" },
      { status: 400 }
    );
  }
  const invoices = listInvoices();
  const invoice = invoices.find((i) => i.id === invoiceId);
  if (!invoice) {
    return NextResponse.json({ error: "invoice not found" }, { status: 404 });
  }
  // Server rule (v0.11.2, review item 2b): promised_date must be a
  // real calendar date no more than 90 days from today — see
  // validatePromiseDate in lib/rules.ts for the reasoning.
  const dateError = validatePromiseDate(promisedDate);
  if (dateError) {
    return NextResponse.json({ error: dateError }, { status: 400 });
  }
  if (invoice.status === "SETTLED") {
    return NextResponse.json(
      { error: "invoice is already settled — nothing to promise" },
      { status: 409 }
    );
  }
  if (!canAskPayment(invoice.status === "DISPUTED")) {
    return NextResponse.json(
      {
        error:
          "Dispute open on this invoice — no new payment promise while it is unresolved.",
      },
      { status: 409 }
    );
  }
  // A promise may never exceed the invoice it promises against.
  const amountError = validatePromiseAmount(amount, invoice.amount);
  if (amountError) {
    return NextResponse.json({ error: amountError }, { status: 400 });
  }

  const shop = listShops().find((s) => s.id === invoice.shop_id);
  if (!shop) {
    return NextResponse.json({ error: "shop not found" }, { status: 404 });
  }
  // The cap check + insert are ONE atomic transaction
  // (lockPromiseAtomic, BEGIN IMMEDIATE): two concurrent locks for the
  // same retailer cannot both see the same room and both get in. The
  // week is the ISO week of the new promise's promised_date.
  const lock = lockPromiseAtomic(invoiceId, amount, promisedDate);
  // Offers are computed from the room before this lock and returned on
  // both outcomes — the blocked caller gets alternatives to tap, the
  // successful caller gets what else still fits.
  const offers = () =>
    promiseOptions(
      { amount: invoice.amount, dueDateISO: invoice.due_date },
      { weeklyCap: shop.weekly_cap, distributorName: getDistributorNameForShop(shop.id) ?? undefined },
      lockedTotalForShop(shop.id, promisedDate)
    );
  if (!lock.ok) {
    const { options, suggestedAmount } = offers();
    const amountFault = /exceeds the invoice amount|positive number/.test(lock.error);
    return NextResponse.json(
      {
        error: lock.error,
        allowed: false,
        suggestedAmount,
        options,
      },
      { status: amountFault ? 400 : 409 }
    );
  }

  const id = lock.promiseId;
  const { options, suggestedAmount } = offers();
  return NextResponse.json(
    {
      id,
      allowed: true,
      message: `Promise locked: ৳${amount.toLocaleString("en-IN")} for ${invoice.number} on ${promisedDate}.`,
      suggestedAmount,
      options,
    },
    { status: 201 }
  );
}
