import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { aiCallsForInvoice, aiCallsForToday, aiCallsOn, scheduleAiCall, stationState } from "@/lib/ai-call/calls";

export const runtime = "nodejs";

/** Live state. ?invoiceId= for one bill, otherwise what Today shows. */
export async function GET(req: Request) {
  const user = await requireStaffUser(req);
  if (user instanceof Response) return user;
  if (!(await aiCallsOn(user.distributorId))) return NextResponse.json({ error: "AI calls are not set up for this workspace." }, { status: 404 });
  const invoiceId = Number(new URL(req.url).searchParams.get("invoiceId") ?? 0);
  if (!Number.isInteger(invoiceId) || invoiceId < 0 || invoiceId > 2147483647) return NextResponse.json({ error: "Choose a bill." }, { status: 400 });
  const calls = invoiceId ? await aiCallsForInvoice(user.distributorId, invoiceId) : await aiCallsForToday(user.distributorId);
  return NextResponse.json({ calls, station: stationState() }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  const user = await requireStaffUser(req);
  if (user instanceof Response) return user;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const out = await scheduleAiCall(user.distributorId, user.id, await req.json().catch(() => null), user.role === "admin");
  return NextResponse.json(out, { status: out.status });
}
