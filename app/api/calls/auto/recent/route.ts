import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import {
  listRecentCalls,
  listInvoices,
  listShops,
  getAutoCallSettings,
  getCallHistory,
} from "@/lib/db";
import { selectAutoCallCandidates, twilioConfigured } from "@/lib/auto-call";
import { greetingFallback } from "@/lib/call";

export const runtime = "nodejs";

// The live showcase view's data (v0.11.14): the calling server's
// settings, the queue it will dial next, why the rest are skipped,
// and the latest calls with the Bangla line the retailer hears.
// Staff-only. The client polls this every few seconds while the
// queue page is open; nothing here is simulated — a call with no
// provider shows status 'failed' and outcome 'no_provider'.
//
// v0.11.16, tenant isolation (review P0): the queue, the skipped
// reasons and the recent calls are filtered to the caller's
// distributor. The candidate selection itself (lib/auto-call.ts)
// stays global — the worker tick runs on the server secret with no
// staff session and dials for all distributors — but this staff
// response only ever carries this distributor's rows. The auto-call
// settings are one global row by design (known limitation): every
// distributor's admin reads and edits the same hours and limits.
export async function GET(req: Request) {
  const session = requireStaffUser(req);
  if (session instanceof Response) return session;
  const distributorId = session.distributorId;
  const settings = getAutoCallSettings();
  const { due, skipped } = selectAutoCallCandidates(new Date(), settings);
  const isMine = (shop: { distributor_id?: number } | undefined) =>
    (shop?.distributor_id ?? 1) === distributorId;
  const myDue = due.filter((d) => isMine(d.shop));
  const mySkipped = skipped.filter((s) => isMine(s.shop));
  const invoices = listInvoices(distributorId);
  const shops = listShops(distributorId);
  const recent = listRecentCalls(10, distributorId).map((c) => {
    const history = getCallHistory(c.id);
    const lastAssistant = [...history].reverse().find((t) => t.role === "assistant");
    const invoice = invoices.find((i) => i.id === c.invoice_id);
    const shop = shops.find((s) => s.id === c.shop_id);
    const greeting =
      lastAssistant?.content ?? (invoice ? greetingFallback(invoice, shop) : null);
    return {
      id: c.id,
      sid: c.twilio_sid,
      status: c.status,
      outcome: c.outcome,
      source: c.source,
      duration: c.duration,
      createdAt: c.created_at,
      shopName: c.shop_name,
      invoiceNumber: c.invoice_number,
      amount: invoice?.amount ?? null,
      greeting,
    };
  });
  return NextResponse.json({
    settings,
    twilioConfigured: twilioConfigured(),
    queue: myDue.map((d) => ({
      invoiceId: d.invoice.id,
      number: d.invoice.number,
      shopName: d.shop?.name ?? "",
      amount: d.invoice.amount,
      dueDate: d.invoice.due_date,
      daysOverdue: d.daysOverdue,
    })),
    skipped: mySkipped.slice(0, 20).map((s) => ({
      invoiceId: s.invoice.id,
      number: s.invoice.number,
      shopName: s.shop?.name ?? "",
      reason: s.reason,
    })),
    recent,
  });
}
