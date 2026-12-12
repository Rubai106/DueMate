import { NextResponse } from "next/server";
import { dismissOnboarding } from "@/lib/db";
import { requireAdminUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";

export const runtime = "nodejs";

// Dismiss the onboarding checklist (v0.21.0). Workspace admin only,
// recorded on the workspace so it stays dismissed for everyone in
// it. Scoped to the caller's own distributor by construction — the
// session decides which workspace, never the request body.
export async function POST(req: Request) {
  const session = await requireAdminUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  await dismissOnboarding(session.distributorId);
  return NextResponse.json({ dismissed: true });
}
