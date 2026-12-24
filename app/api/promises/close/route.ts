import { positiveInt } from "@/lib/api-helpers";
import { tenantPromise } from "@/lib/db";
import { NextResponse } from "next/server";
import { listPromises, closePromise } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";

export const runtime = "nodejs";

// Close out a locked promise. KEPT mints the PromiseProof receipt.
//
// v0.11.16, tenant isolation (review P0): the promise must belong to
// the caller's distributor — another distributor's promise answers
// 404, the same as a missing one.
export async function POST(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const bkGate = await bookkeepingGate(session.distributorId);
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  const body = await req.json().catch(() => null);
  const promiseId = positiveInt(body?.promiseId) ?? 0;
  const outcome = String(body?.outcome ?? "");
  if (!promiseId || (outcome !== "KEPT" && outcome !== "BROKEN")) {
    return NextResponse.json({ error: "promiseId and outcome KEPT|BROKEN are required" }, { status: 400 });
  }
  const promise = await tenantPromise(promiseId,session.distributorId);
  if (!promise) return NextResponse.json({ error: "promise not found" }, { status: 404 });
  // The LOCKED check lives INSIDE closePromise (v0.11.2, review item
  // 2a): a check here, outside the transaction, races — two concurrent
  // closes both see LOCKED and the second overwrites the first's
  // outcome. closePromise's conditional UPDATE (WHERE status =
  // 'LOCKED') admits exactly one closer; the loser gets alreadyClosed
  // and this route answers 409 instead of overwriting.
  const result = await closePromise(promiseId, outcome);
  // v0.28.0 (F8): kept needs verified money, for the owner as well.
  if (!result.ok && !result.alreadyClosed) {
    const { error, promised, covered, missing, reported } = result;
    return NextResponse.json({ error, promised, covered, missing, reported }, { status: 409 });
  }
  if (!result.ok) {
    return NextResponse.json(
      { error: `promise is already ${result.status.toLowerCase()}` },
      { status: 409 }
    );
  }
  const { receiptCode } = result;
  return NextResponse.json({
    promiseId,
    outcome,
    receiptCode,
    // v0.14.0, Batch 3, audit J-P1-15: the BROKEN message had the
    // direction backwards — it said a broken promise moves the shop
    // up the queue. A broken promise costs the shop the +5
    // kept-promises trust bonus in prioritise(), so it drops in the
    // queue (overdue/size/history still count). The trust bonus
    // itself stays — dropping it is the owner's decision, recorded
    // open in FIX_REPORT.md.
    message:
      outcome === "KEPT"
        ? `Promise kept. Receipt #${receiptCode} issued.`
        : "Promise marked broken. No receipt, no public record — the shop loses its kept-promise standing in the call queue.",
  });
}
