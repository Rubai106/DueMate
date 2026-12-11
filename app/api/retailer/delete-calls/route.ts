import { NextResponse } from "next/server";
import { requireRetailer } from "@/lib/retailer-links";
import { scrubCallHistoryForShop } from "@/lib/retention";
import { requireCsrf } from "@/lib/csrf";

export const runtime = "nodejs";

// The retailer's own erasure path (v0.12.2, ~73 plan Batch 1, audit E
// §14 F8). The retailer asks from their own one-time-link session —
// identity is the session's shop, so the route can only ever touch
// the caller's own transcripts (there is no shopId in the body to
// tamper with). Scrubbing deletes the words of every call to that
// shop; the call rows stay as the audit log (status, outcome, date),
// and promises, invoices, and payments are untouched.
export async function POST(req: Request) {
  const retailer = await requireRetailer(req);
  if (retailer instanceof Response) return retailer;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const scrubbed = await scrubCallHistoryForShop(retailer.shopId);
  return NextResponse.json({
    transcriptsDeleted: scrubbed,
    message:
      scrubbed === 0
        ? "No call transcripts to delete — your call history is already empty."
        : `Deleted ${scrubbed} call recording(s). Your invoices, promises, and payments are untouched.`,
  });
}
