import { NextResponse } from "next/server";
import { verifyReceipt } from "@/lib/db";

export const runtime = "nodejs";

// GET /api/receipts/verify?code=DM-1042 — re-check a PromiseProof receipt.
// The stored hash is recomputed from the receipt's own facts (code,
// promise, amount, promised date); a code alone proves nothing, and a
// forged or mistyped code answers valid: false (or 404 when unknown).
export async function GET(req: Request) {
  const code = new URL(req.url).searchParams.get("code")?.trim() ?? "";
  if (!code) {
    return NextResponse.json({ error: "code query parameter is required" }, { status: 400 });
  }
  const result = verifyReceipt(code);
  if (!result) {
    return NextResponse.json({ code, valid: false, error: "no receipt with that code" }, { status: 404 });
  }
  return NextResponse.json(result);
}
