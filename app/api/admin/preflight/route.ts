import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/auth";
import { runPreflight } from "@/lib/preflight";

export const runtime = "nodejs";

// Demo-day preflight (v0.15.0, Batch 4, audit J-P1-05), admin only.
// Runs the same checks as `node scripts/preflight.mjs` and returns
// them as JSON: PASS / FAIL / WARN / SKIP per item, each FAIL naming
// the exact fix. `ok` is false when any check FAILs. The response
// carries NO secret, key or token — booleans and counts only.
// v0.28.0 (AUTH-4): platform admin, not any workspace owner — the counts and
// missing-secret names cover the whole deployment.
export async function GET(req: Request) {
  const admin = await requirePlatformAdmin(req);
  if (admin) return admin;
  const result = await runPreflight();
  return NextResponse.json(result);
}
