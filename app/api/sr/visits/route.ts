import { NextResponse } from "next/server";
import { fieldVisitForKey, getPool, recordFieldVisitOnce, VISIT_OUTCOMES, type VisitOutcome } from "@/lib/db";
import { notYourShop, requireSr } from "@/lib/sr";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";
import { dhakaToday, positiveInt, routeErrorResponse } from "@/lib/api-helpers";
import { isRealCalendarDate } from "@/lib/importRows";
import { formatTaka } from "@/lib/format";
import { recordContactEvent } from "@/lib/intelligence-db";
import { contactStatusForShops } from "@/lib/contact-status";

export const runtime = "nodejs";

// v0.22.0 — record what happened at the shop. Staff-entered: a proposed
// date here is NOT a retailer-confirmed commitment, and "payment reported"
// is NOT money — cash goes through /api/sr/cash (pending owner check).
export async function POST(req: Request) {
  const g = await requireSr(req);
  if (g instanceof Response) return g;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const bkGate = await bookkeepingGate(g.session.distributorId);
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  const body = await req.json().catch(() => null);
  const shopId = positiveInt(body?.shopId);
  if (!shopId || !g.shopIds.has(shopId)) return notYourShop();
  const outcome = String(body?.outcome ?? "") as VisitOutcome;
  if (!VISIT_OUTCOMES.includes(outcome)) return NextResponse.json({ error: "choose what happened at the shop" }, { status: 400 });
  const invoiceId = body?.invoiceId ? positiveInt(body.invoiceId) : null;
  const proposedAmount = body?.proposedAmount ? positiveInt(body.proposedAmount) : null;
  const proposedDate = body?.proposedDate ? String(body.proposedDate) : null;
  if (proposedDate && !isRealCalendarDate(proposedDate)) return NextResponse.json({ error: "the proposed date is not a real date" }, { status: 400 });
  if (outcome === "proposed_date" && (!proposedDate || !proposedAmount)) {
    return NextResponse.json({ error: "a proposed date needs both the amount and the date the retailer said" }, { status: 400 });
  }
  const note = String(body?.note ?? "").trim().slice(0, 500);
  // v0.28.0 (F18): optional idempotencyKey, as /api/sr/cash. A retry after a
  // lost answer gets the first visit back, before any rule that may have
  // changed since (hours, today's date), and counts no second contact.
  const requestKey = String(body?.idempotencyKey ?? "").trim().slice(0, 200) || null;
  const visit = { distributorId: g.session.distributorId, userId: g.session.id, shopId, invoiceId, outcome, proposedAmount, proposedDate, note };
  const repeated = (id: number) => NextResponse.json({ id, recorded: true, reviewNeeded: true, duplicate: true });
  try {
    const prior = requestKey ? await fieldVisitForKey(visit, requestKey) : null;
    if (prior) return repeated(prior);
  } catch (e) {
    return routeErrorResponse(e);
  }
  // v0.28.0 (F17): what the retailer is said to have offered must be
  // possible, as on their own form: not in the past, not above what is owed.
  if (outcome === "proposed_date") {
    if (proposedDate! < dhakaToday()) return NextResponse.json({ error: "the proposed date is in the past — enter today or a later date" }, { status: 400 });
    const owed = (await getPool().query(
      "SELECT sum(collectible) AS n FROM invoice_financial_state WHERE shop_id=$1 AND ($2::int IS NULL OR id=$2)", [shopId, invoiceId])).rows[0].n;
    // No row at all = not this shop's bill: recordFieldVisitOnce answers 404.
    if (owed !== null && proposedAmount! > Number(owed))
      return NextResponse.json({ error: `the amount is more than ${invoiceId ? "this bill's" : "this shop's"} remaining ${formatTaka(Number(owed))}` }, { status: 400 });
  }
  // v0.26.0: opt-out and the contact window apply to field visits too —
  // a retailer who asked not to be contacted is not visited to ask about
  // money, and nothing is started outside contact hours. Same central
  // policy the bill-link and follow-up routes use (read-only here; the
  // visit is recorded as a contact event below).
  const status = (await contactStatusForShops(g.session.distributorId, [shopId])).get(shopId);
  if (status?.optedOut)
    return NextResponse.json({ error: "This retailer asked not to be contacted. Do not visit to ask about money." }, { status: 403 });
  if (status && !status.insideHours)
    return NextResponse.json({ error: status.blocks.find((x) => x.key === "outside_hours")?.detail }, { status: 403 });
  try {
    const { id, duplicate } = await recordFieldVisitOnce(visit, requestKey);
    if (duplicate) return repeated(id);
    // A visit that already happened is recorded as a counted contact
    // attempt (it feeds frequency/cooldown for later initiations);
    // recording it is evidence and is never policy-blocked.
    try {
      await recordContactEvent(g.session.distributorId, shopId, invoiceId, "sr_visit",
        `sr:${g.session.username}`, "allowed", `Field visit recorded: ${outcome}`);
    } catch { /* audit best-effort; the visit itself is saved */ }
    return NextResponse.json({ id, recorded: true, reviewNeeded: true }, { status: 201 });
  } catch (e) {
    return routeErrorResponse(e);
  }
}
