import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";
import { cancelAiCall, reviewAiCall } from "@/lib/ai-call/calls";

export const runtime = "nodejs";

/** { decision: "cancel" | "apply" | "dismiss", amount?, date?, category? } */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await requireStaffUser(req);
  if (user instanceof Response) return user;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0 || id > 2147483647) return NextResponse.json({ error: "Call not found." }, { status: 404 });
  const body = await req.json().catch(() => null);
  if (body?.decision === "cancel") {
    const out = await cancelAiCall(user.distributorId, id, user.role === "admin");
    return NextResponse.json(out, { status: out.status });
  }
  const gate = await bookkeepingGate(user.distributorId);
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const out = await reviewAiCall(user.distributorId, user.id, id, body, user.role === "admin");
  return NextResponse.json(out, { status: out.status });
}
