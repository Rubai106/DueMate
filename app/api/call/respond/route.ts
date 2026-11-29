import { NextResponse } from "next/server";
import { runCallTurn } from "@/lib/call";
import { requireStaff } from "@/lib/auth";

export const runtime = "nodejs";

// One turn of the live voice call. A real LLM (Groq) converses in Bangla;
// the rules still rule — a disputed invoice or a do-not-call shop never
// reaches the model. The distributor's rules are injected into the system
// prompt, so the model negotiates inside them instead of agreeing to
// anything: the invoice amount, the retailer's weekly cap, the latest
// acceptable date, and the allowed installments. The model ends its reply
// with exactly one marker: [PROMISE:YYYY-MM-DD] (or
// [PROMISE:YYYY-MM-DD:amount] for a partial payment) when the retailer
// agreed a date, [DISPUTE] when they raise a problem with the goods/bill,
// otherwise [NONE]. The marker is stripped from the spoken text and
// returned as the action. On a dispute, the retailer's own last words are
// returned as the detail, so the dispute is raised in their words.
//
// The brain lives in lib/call.ts and is shared with the real phone call
// (/api/call/twiml) — this route is only the browser-demo wrapper.
export async function POST(req: Request) {
  const staff = requireStaff(req);
  if (staff) return staff;
  const body = await req.json().catch(() => null);
  const invoiceId = Number(body?.invoiceId);
  const history = Array.isArray(body?.history) ? body.history : [];
  const result = await runCallTurn(invoiceId, history);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ reply: result.reply, action: result.action });
}
