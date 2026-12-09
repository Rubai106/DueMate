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
// v0.11.17, per-distributor calling hours: the queue, the skipped
// reasons, the recent calls AND the settings are all scoped to the
// signed-in distributor. The candidate selection itself
// (lib/auto-call.ts) is scoped the same way, so this staff response
// only ever carries the rows of that distributor, and an admin reads
// and edits only the hours and limits of their own distributor.
export async function GET(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const distributorId = session.distributorId;
  const settings = await getAutoCallSettings(distributorId);
  const { due, skipped } = await selectAutoCallCandidates(new Date(), settings, distributorId);
  // v0.11.17: the selection is already scoped to this distributor,
  // so the per-row filter is no longer needed.
  const myDue = due;
  const mySkipped = skipped;
  const invoices = await listInvoices(distributorId);
  const shops = await listShops(distributorId);
  const recent = await Promise.all((await listRecentCalls(10, distributorId)).map(async (c) => {
    const history = await getCallHistory(c.id);
    const lastAssistant = [...history].reverse().find((t) => t.role === "assistant");
    const invoice = invoices.find((i) => i.id === c.invoice_id);
    const shop = shops.find((s) => s.id === c.shop_id);
    const greeting =
      lastAssistant?.content ?? (invoice ? await greetingFallback(invoice, shop) : null);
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
  }));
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
