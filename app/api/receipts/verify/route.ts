import { NextResponse } from "next/server";
import { verifyReceipt } from "@/lib/db";
import {
  checkReceiptVerifyRateLimit,
  receiptVerifyClientKey,
} from "@/lib/receipts";

export const runtime = "nodejs";

// GET /api/receipts/verify?code=DM-1042 — re-check a PromiseProof receipt.
// The stored hash is recomputed from the receipt's own facts (code,
// promise, amount, promised date); a code alone proves nothing, and a
// forged or mistyped code answers valid: false (or 404 when unknown).
//
// Rate-limited (v0.11.16, review item 10): 30 checks per 10 minutes
// per client — the limiter lives in lib/receipts.ts, since a route
// file may only export handlers. Over the limit answers a clear 429
// with Retry-After, never a silent failure.
export async function GET(req: Request) {
  const code = new URL(req.url).searchParams.get("code")?.trim() ?? "";
  if (!code) {
    return NextResponse.json({ error: "code query parameter is required" }, { status: 400 });
  }
  const limit = checkReceiptVerifyRateLimit(receiptVerifyClientKey(req));
  if (!limit.allowed) {
    const retryAfter = Math.max(1, Math.ceil((limit.resetAt - Date.now()) / 1000));
    return NextResponse.json(
      { error: "Too many receipt checks — please wait a few minutes and try again." },
      { status: 429, headers: { "Retry-After": String(retryAfter) } }
    );
  }
  const result = await verifyReceipt(code);
  if (!result) {
    return NextResponse.json({ code, valid: false, error: "no receipt with that code" }, { status: 404 });
  }
  return NextResponse.json(result);
}
