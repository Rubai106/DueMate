import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { listImportBatches } from "@/lib/db";

export const runtime = "nodejs";

// v0.22.0 — this workspace's recorded import batches, newest first.
export async function GET(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  return NextResponse.json({ batches: await listImportBatches(session.distributorId, 50) });
}
