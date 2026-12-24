import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { browserTurn } from "@/lib/browser-turns";
import { requireStaffUser } from "@/lib/auth";
import { requireAiRateLimit, readJsonBodyWithLimit } from "@/lib/ai-rate-limit";
import { listInvoices } from "@/lib/db";
import { requireCsrf } from "@/lib/csrf";
import { callingGate, callLimitGate } from "@/lib/workspace";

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
//
// Abuse guard (v0.11.0, Phase 3 item 3b): staff session first, then a
// per-session rate limit (30 requests / 10 minutes, see
// lib/ai-rate-limit.ts), then a 64 KB JSON body cap. A normal demo —
// one turn per spoken exchange — never comes near the limit.
//
// v0.11.16, tenant isolation (review P0): the invoice must belong to
// the caller's distributor — another distributor's invoice answers
// 404 before the brain (and its amounts and caps) is ever reached.
export async function POST(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const limited = await requireAiRateLimit(req, "respond");
  if (limited) return limited;
  const parsed = await readJsonBodyWithLimit(req);
  if ("response" in parsed) return parsed.response;
  const body=parsed.body as Record<string,unknown>|null;
  const invoiceId=positiveInt(body?.invoiceId) ?? 0;
  if(!Number.isSafeInteger(invoiceId)||invoiceId<=0) return NextResponse.json({error:"Invoice required"},{status:400});
  // Older clients can send their last utterance. All assistant turns are loaded from PostgreSQL.
  const last=Array.isArray(body?.history)?body.history.at(-1):null;
  const text=String(body?.text??(last?.role==="user"?last.content:"")??"").trim();
  if(text.length>1500) return NextResponse.json({error:"Please use a shorter reply"},{status:400});
  // v0.21.0, approval gate: the browser negotiation is AI calling —
  // locked for trial (unapproved) and suspended workspaces, exactly
  // like the phone paths. Approved workspaces pass untouched.
  const workspace=await callingGate(session.distributorId);
  if(!workspace.ok) return NextResponse.json({error:workspace.error},{status:workspace.status});
  // Monthly AI limit (lib/workspace.ts AI_USAGE_LIMIT_DEFINITION):
  // provider_usage_events this Dhaka month, chat+ASR+TTS each 1.
  // Checked before the turn so a capped workspace spends nothing.
  const aiLimit=await callLimitGate(session.distributorId);
  if(!aiLimit.ok) return NextResponse.json({error:aiLimit.error},{status:aiLimit.status});
  // v0.25.0: the browser conversation is a practice tool (Follow-up ·
  // Practice). On real data it is fully non-mutating server-side: no
  // commitment, no consent withdrawal, no dispute, no collection pause
  // (lib/browser-turns.ts practice mode). Only the sample scope
  // (disposable demo dataset OR a seeded sample workspace —
  // lib/db.ts isSampleScopeWorkspace, the same scope the Practice
  // page and the consent gate use) saves sample records. Decided
  // here server-side — a client flag can never turn practice into
  // a real action.
  const practice = true; // always non-mutating, even in sample workspace (v0.25.7)
  if(body?.commit===true && practice)
    return NextResponse.json({error:"Practice conversations never create commitments. Record a proposal from Follow-up — the retailer answers on their own link, or staff record their answer in person with the retailer present."},{status:403});
  const result=await browserTurn(session,invoiceId,String(body?.conversation??""),Number(body?.revision??0),text,body?.commit===true,{practice});
  return NextResponse.json(result,{status:result.status});
}
