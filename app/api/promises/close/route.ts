import { NextResponse } from "next/server";
import { listPromises, closePromise } from "@/lib/db";
import { requireStaff } from "@/lib/auth";

export const runtime = "nodejs";

// Close out a locked promise. KEPT mints the PromiseProof receipt.
export async function POST(req: Request) {
  const staff = requireStaff(req);
  if (staff) return staff;
  const body = await req.json().catch(() => null);
  const promiseId = Number(body?.promiseId);
  const outcome = String(body?.outcome ?? "");
  if (!promiseId || (outcome !== "KEPT" && outcome !== "BROKEN")) {
    return NextResponse.json({ error: "promiseId and outcome KEPT|BROKEN are required" }, { status: 400 });
  }
  const promise = listPromises().find((p) => p.id === promiseId);
  if (!promise) return NextResponse.json({ error: "promise not found" }, { status: 404 });
  if (promise.status !== "LOCKED") {
    return NextResponse.json({ error: `promise is already ${promise.status.toLowerCase()}` }, { status: 409 });
  }
  const { receiptCode } = closePromise(promiseId, outcome);
  return NextResponse.json({
    promiseId,
    outcome,
    receiptCode,
    message:
      outcome === "KEPT"
        ? `Promise kept. Receipt #${receiptCode} issued.`
        : "Promise marked broken. No receipt, no public record — the shop just moves up the call queue.",
  });
}
