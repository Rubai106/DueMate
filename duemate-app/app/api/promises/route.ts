import { NextResponse } from "next/server";
import {
  listInvoices,
  listPromises,
  listShops,
  lockedTotalForShop,
  createPromise,
} from "@/lib/db";
import { checkPromiseLock, canAskPayment, validatePromiseAmount } from "@/lib/rules";

export const runtime = "nodejs";

export async function GET() {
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
  const locked = lockedTotalForShop(shop.id);
  const check = checkPromiseLock(shop.weekly_cap, locked, amount);
  if (!check.allowed) {
    return NextResponse.json(
      {
        error: check.reason,
        allowed: false,
        suggestedAmount: Math.max(0, check.remaining),
      },
      { status: 409 }
    );
  }

  const id = createPromise(invoiceId, amount, promisedDate);
  return NextResponse.json(
    {
      id,
      allowed: true,
      message: `Promise locked: ৳${amount.toLocaleString("en-IN")} for ${invoice.number} on ${promisedDate}.`,
    },
    { status: 201 }
  );
}
