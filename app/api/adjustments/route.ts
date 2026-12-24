import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { parseTakaInput } from "@/lib/format";
import { ADJUSTMENT_CATEGORIES, createAdjustment, listAdjustments, type AdjustmentCategory } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";
import { canPrepareAdjustment } from "@/lib/roles";

export const runtime = "nodejs";

// v0.22.0 — credit notes. GET lists this workspace's notes (?status=,
// ?invoiceId=). POST drafts one (or drafts and submits it with
// submit:true). A note never changes a balance until it is approved via
// POST /api/adjustments/[id] {action:"approve"}.
export async function GET(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const url = new URL(req.url);
  const status = url.searchParams.get("status") ?? undefined;
  const wanted = url.searchParams.get("invoiceId");
  const invoiceId = wanted ? positiveInt(wanted) : undefined;
  if (invoiceId === null) return NextResponse.json({ error: "Choose the invoice." }, { status: 400 });
  return NextResponse.json({ adjustments: await listAdjustments(session.distributorId, { status, invoiceId }) });
}

export async function POST(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const bkGate = await bookkeepingGate(session.distributorId);
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  if (!canPrepareAdjustment(session.role)) {
    return NextResponse.json({ error: "your role cannot prepare credit notes" }, { status: 403 });
  }
  const body = await req.json().catch(() => null);
  const invoiceId = positiveInt(body?.invoiceId) ?? 0;
  const category = String(body?.category ?? "") as AdjustmentCategory;
  const description = String(body?.description ?? "").trim();
  const reason = String(body?.reason ?? "").trim();
  const supportingRef = String(body?.supportingRef ?? "").trim().slice(0, 200);
  const amount = parseTakaInput(body?.amount);
  const quantity = body?.quantity === undefined || body?.quantity === null || body?.quantity === "" ? null : Number(body.quantity);
  const idempotencyKey = body?.idempotencyKey ? String(body.idempotencyKey).slice(0, 100) : null;
  const errors: string[] = [];
  if (!Number.isInteger(invoiceId) || invoiceId <= 0) errors.push("choose the invoice");
  if (!ADJUSTMENT_CATEGORIES.includes(category)) errors.push("choose a type: return, damaged, expired, scheme, trade discount, commercial or other");
  if (description.length < 2 || description.length > 300) errors.push("describe the item (2–300 characters)");
  if (reason.length < 3 || reason.length > 500) errors.push("give a reason (3–500 characters)");
  if (!Number.isInteger(amount) || amount <= 0 || amount > 2147483647) errors.push("the amount must be a whole number of taka above 0");
  // The column holds two decimals: 0.001 would be stored as 0.
  if (quantity !== null && !(quantity >= 0.01 && quantity <= 9999999999.99 && Number(quantity.toFixed(2)) === quantity))
    errors.push("quantity must be a positive number with at most 2 decimals, or left empty");
  if (category === "other" && reason.length < 10) errors.push("an 'other' credit needs a fuller explanation (at least 10 characters)");
  if (errors.length) return NextResponse.json({ error: errors.join("; ") }, { status: 400 });
  const result = await createAdjustment({
    distributorId: session.distributorId,
    actor: { id: session.id, role: session.role },
    invoiceId, category, description, quantity, amount, reason, supportingRef, idempotencyKey,
    submit: body?.submit === true,
  });
  return NextResponse.json(result.body, { status: result.status });
}
