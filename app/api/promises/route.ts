import { NextResponse } from "next/server";
import {
  listInvoices,
  listPromises,
  listShops,
  lockedTotalForShop,
  lockPromiseAtomic,
  getDistributorNameForShop,
  paidTotalForInvoice,
} from "@/lib/db";
import { canAskPayment, validatePromiseAmount, validatePromiseDate, promiseOptions } from "@/lib/rules";
import { requireStaffUser } from "@/lib/auth";
import { formatTaka } from "@/lib/format";
import { requireCsrf } from "@/lib/csrf";

export const runtime = "nodejs";

// v0.11.16, tenant isolation (review P0): every read and write here is
// scoped to the signed-in user's distributor. An invoice that belongs
// to another distributor answers 404 — the same as a missing invoice —
// so one distributor's staff can neither see nor lock the other's
// records. The shared Promise Lock sum (lockedTotalForShop) is the ONE
// cross-tenant read, and it never leaves the server as a number: the
// responses below carry only the offers, never the cap, the locked
// total, the remaining room, or the suggestedAmount (review P1).

export async function GET(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const distributorId = session.distributorId;
  const invoiceId = Number(new URL(req.url).searchParams.get("invoiceId") ?? "");
  if (invoiceId) {
    // Privacy-safe offers for one invoice: computed server-side, carrying
    // only the invoice's own figures and the offers. Never the cap, the
    // locked total, the remaining room, or a suggested amount.
    const invoice = (await listInvoices(distributorId)).find((i) => i.id === invoiceId);
    if (!invoice) {
      return NextResponse.json({ error: "invoice not found" }, { status: 404 });
    }
    const shop = (await listShops(distributorId)).find((s) => s.id === invoice.shop_id);
    if (!shop) {
      return NextResponse.json({ error: "shop not found" }, { status: 404 });
    }
    const outstanding = invoice.amount - await paidTotalForInvoice(invoice.id);
    const { options } = promiseOptions(
      { amount: outstanding, dueDateISO: invoice.due_date },
      { weeklyCap: shop.weekly_cap, distributorName: await getDistributorNameForShop(shop.id) ?? undefined },
      // Weekly room (v0.11.0, Phase 2 item 2a): offers are computed
      // against LOCKED promises in the ISO week of the invoice due date
      // — the week a promise for this invoice would fall in.
      await lockedTotalForShop(shop.id, invoice.due_date)
    );
    return NextResponse.json({ invoiceId, options });
  }
  return NextResponse.json(await listPromises(distributorId));
}

// Create a payment promise. The server — not the UI — enforces the Lock:
// the shop's weekly cap (set by the retailer) plus everything already
// LOCKED for that shop decides whether this promise is accepted.
// A disputed invoice refuses outright (Dispute-First Gate).
//
// Privacy: the reply reveals only whether the promise was accepted and,
// when blocked, a generic next step — never a number. The retailer's
// weekly cap, locked total, remaining room and any suggested amount are
// NEVER sent to the caller — the distributor's screen sees only "yes"
// or "no" plus the offers.
export async function POST(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const distributorId = session.distributorId;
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
  const invoices = await listInvoices(distributorId);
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
  // A promise may never exceed what is still owed on the invoice
  // (v0.11.16, review P1 item 4): the outstanding balance — the
  // invoice amount minus matched payments — not the original total.
  const outstanding = invoice.amount - await paidTotalForInvoice(invoice.id);
  const amountError = validatePromiseAmount(amount, outstanding);
  if (amountError) {
    return NextResponse.json({ error: amountError }, { status: 400 });
  }

  const shop = (await listShops(distributorId)).find((s) => s.id === invoice.shop_id);
  if (!shop) {
    return NextResponse.json({ error: "shop not found" }, { status: 404 });
  }
  // The cap check + insert are ONE atomic transaction
  // (lockPromiseAtomic, BEGIN IMMEDIATE): two concurrent locks for the
  // same retailer cannot both see the same room and both get in. The
  // week is the ISO week of the new promise's promised_date.
  const lock = await lockPromiseAtomic(invoiceId, amount, promisedDate);
  // Offers are computed from the room before this lock and returned on
  // both outcomes — the blocked caller gets alternatives to tap, the
  // successful caller gets what else still fits. The offers carry
  // amounts to pay, never the cap, the locked total or the room.
  const offers = async () =>
    promiseOptions(
      { amount: outstanding, dueDateISO: invoice.due_date },
      { weeklyCap: shop.weekly_cap, distributorName: await getDistributorNameForShop(shop.id) ?? undefined },
      await lockedTotalForShop(shop.id, promisedDate)
    );
  if (!lock.ok) {
    const { options } = await offers();
    const amountFault = /exceeds the (invoice amount|outstanding balance)|positive number/.test(lock.error);
    return NextResponse.json(
      {
        error: lock.error,
        allowed: false,
        nextStep:
          "Try a smaller amount or a later date, or ask a person to check it with the retailer.",
        options,
      },
      { status: amountFault ? 400 : 409 }
    );
  }

  const id = lock.promiseId;
  const { options } = await offers();
  return NextResponse.json(
    {
      id,
      allowed: true,
      message: `Promise locked: ${formatTaka(amount)} for ${invoice.number} on ${promisedDate}.`,
      options,
    },
    { status: 201 }
  );
}
