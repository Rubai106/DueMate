import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { requireRetailer } from "@/lib/retailer-links";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";
import { shopWorkspace } from "@/lib/db";
import { decideProposalAsRetailer, proposalsForRetailer } from "@/lib/commitments";

export const runtime = "nodejs";

// v0.24.0 — the retailer's own answer to a proposal the distributor's
// staff recorded. Confirming creates the commitment (all Promise Lock
// checks run again at this moment); declining changes nothing else.
export async function GET(req: Request) {
  const retailer = await requireRetailer(req);
  if (retailer instanceof Response) return retailer;
  return NextResponse.json({ proposals: await proposalsForRetailer(retailer.shopId) });
}

export async function POST(req: Request) {
  const retailer = await requireRetailer(req);
  if (retailer instanceof Response) return retailer;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const ws = await shopWorkspace(retailer.shopId);
  const gate = ws ? await bookkeepingGate(ws.distributor_id) : { ok: false, status: 404, error: "shop not found" };
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const body = await req.json().catch(() => null);
  const id = positiveInt(body?.proposalId) ?? 0;
  if (!Number.isSafeInteger(id) || id <= 0 || !["confirm", "decline"].includes(body?.decision))
    return NextResponse.json({ error: "Choose the proposal and confirm or decline." }, { status: 400 });
  const r = await decideProposalAsRetailer(retailer.shopId, id, body.decision, "retailer-link");
  return NextResponse.json(r, { status: r.status });
}
