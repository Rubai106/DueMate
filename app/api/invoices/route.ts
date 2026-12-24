import { positiveInt } from "@/lib/api-helpers";
import { isRealCalendarDate } from "@/lib/importRows";
import { parseTakaInput } from "@/lib/format";
import { NextResponse } from "next/server";
import {
  createInvoice,
  listInvoicesPage,
  listShops,
  INVOICES_DEFAULT_LIMIT,
  INVOICES_MAX_LIMIT,
} from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { invoiceLimitGate, bookkeepingGate } from "@/lib/workspace";
import { withPlanLock } from "@/lib/plan-locks";
import { recordFunnelEventSafe } from "@/lib/funnel";
import { emitInvoiceCreatedSafe } from "@/lib/partner";
import { triggerWebhookDeliverySafe } from "@/lib/webhook-sender";

export const runtime = "nodejs";

// v0.11.16, tenant isolation (review P0): a staff member lists only
// their own distributor's invoices, and an invoice they create must
// belong to one of their own distributor's shops — another
// distributor's shop answers 404, the same as a missing one.
//
// v0.21.3 (R2): the list is paged. It used to return every invoice the
// distributor had, so the response grew without bound as the ledger
// grew. ?limit (default 200, max 1000) and ?offset (default 0) select
// the page; X-Total-Count carries the full count so a caller can page
// through everything. The body stays a bare array, as before.
export async function GET(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const params = new URL(req.url).searchParams;
  const rawLimit = Number.parseInt(params.get("limit") ?? "", 10);
  const rawOffset = Number.parseInt(params.get("offset") ?? "", 10);
  const limit = Number.isFinite(rawLimit)
    ? Math.min(INVOICES_MAX_LIMIT, Math.max(1, rawLimit))
    : INVOICES_DEFAULT_LIMIT;
  const offset = Number.isFinite(rawOffset) ? Math.max(0, rawOffset) : 0;
  const { rows, total } = await listInvoicesPage(session.distributorId, limit, offset);
  const res = NextResponse.json(rows);
  res.headers.set("X-Total-Count", String(total));
  res.headers.set("X-Limit", String(limit));
  res.headers.set("X-Offset", String(offset));
  return res;
}

export async function POST(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const shopId = positiveInt(body?.shopId) ?? 0;
  const number = String(body?.number ?? "").trim();
  const amount = parseTakaInput(body?.amount);
  const dueDate = String(body?.dueDate ?? "");
  const note = String(body?.note ?? "").replace(/\s+/g, " ").trim();
  // Plain, specific errors (v0.23.8): the old combined message named
  // internal fields and never said which value was wrong. Amounts are
  // whole taka, capped at ৳10,00,00,000 — a bigger figure is a typo
  // (extra zeros), not an invoice.
  if (!shopId) return NextResponse.json({ error: "Choose the shop for this invoice." }, { status: 400 });
  if (!number || number.length > 100) return NextResponse.json({ error: "Enter the invoice number (up to 100 characters)." }, { status: 400 });
  if (!Number.isInteger(amount) || amount <= 0) return NextResponse.json({ error: "Enter the amount in whole taka — no decimals, above 0." }, { status: 400 });
  if (amount > 100_000_000) return NextResponse.json({ error: "That amount is over ৳10,00,00,000 (10 crore). Check for extra zeros and enter it again." }, { status: 400 });
  if (!isRealCalendarDate(dueDate)) return NextResponse.json({ error: "Enter a real due date as yyyy-mm-dd, like 2026-12-31." }, { status: 400 });
  if (note.length > 300) return NextResponse.json({ error: "Keep the goods or note under 300 characters." }, { status: 400 });
  if (!(await listShops(session.distributorId)).some((s) => s.id === shopId)) {
    return NextResponse.json({ error: "That shop was not found in your workspace." }, { status: 404 });
  }
  // v0.21.0: trial workspaces are capped at 100 invoices. Gate +
  // create run under the per-workspace plan lock
  // (lib/plan-locks.ts) so concurrent creates cannot both pass the
  // count check and land over the cap; the funnel/partner side
  // effects below stay outside the lock.
  try {
    const created = await withPlanLock(session.distributorId, async () => {
      const limit = await invoiceLimitGate(session.distributorId);
      const bk = await bookkeepingGate(session.distributorId);
      if (!bk.ok) return { ok: false as const, limit: bk };
      if (!limit.ok) return { ok: false as const, limit };
      const id = await createInvoice(shopId, number, amount, dueDate, { text: note, actor: session.id });
      return { ok: true as const, id };
    });
    if (!created.ok) {
      return NextResponse.json({ error: created.limit.error }, { status: created.limit.status });
    }
    const id = created.id;
    // v0.23.1: funnel milestone + partner invoice.created notification
    // record. Both are failure-safe wrappers — neither can fail the
    // invoice creation the user just completed, and the webhook is an
    // outbound record only (it cannot control the ledger).
    await recordFunnelEventSafe(session.distributorId, "first_invoice");
    await emitInvoiceCreatedSafe({
      distributorId: session.distributorId,
      invoice: { id, number: number.trim().toUpperCase(), shop_id: shopId, amount, due_date: dueDate, status: "OPEN" },
    });
    // Opportunistic webhook delivery: fire-and-forget drain of this
    // workspace's due deliveries so the first attempt usually lands
    // within seconds without a mandatory worker. Never awaited,
    // never fails the invoice; retries are the CLI's job
    // (`npm run webhooks:deliver`, docs/PARTNER-INTEGRATION.md).
    void triggerWebhookDeliverySafe(session.distributorId);
    return NextResponse.json({ id }, { status: 201 });
  } catch (e) {
    // v0.21.1: numbers are unique per workspace (migration 0013), so this
    // only ever refers to the caller's own invoices.
    if (typeof e === "object" && e !== null && (e as { code?: unknown }).code === "23505") {
      return NextResponse.json({ error: "You already have an invoice with this number." }, { status: 409 });
    }
    throw e;
  }
}
