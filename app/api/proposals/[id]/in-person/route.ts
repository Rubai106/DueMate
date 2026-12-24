import { positiveInt } from "@/lib/api-helpers";
import { NO_CONTACT_SQL } from "@/lib/consent";
import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { decideProposalAsRetailer } from "@/lib/commitments";
import { recordContact } from "@/lib/intelligence-db";
import { bookkeepingGate } from "@/lib/workspace";

export const runtime = "nodejs";

// v0.25.0 — the retailer answers a proposal in person, on a device staff
// handed to them (a shop visit, or the retailer at the office).
//
// This is staff-attested, and the wording everywhere must say so: the
// request runs in a staff session, the amount to type is shown on the
// same screen (staff already know it), and DueMate cannot verify who typed it. What the typed amount does is force a deliberate
// act with the retailer present, for a decline as well as a confirm —
// it is not proof the retailer typed it. The decision is recorded as
// made in person on staff's device, by name, so anyone reviewing it
// later knows it was not on the retailer's own phone. The retailer's
// own link (/retailer) remains the stronger path.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const staff = await requireStaffUser(req);
  if (staff instanceof Response) return staff;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const id = positiveInt((await params).id) ?? 0;
  const body = await req.json().catch(() => null);
  const decision = body?.decision;
  if (!Number.isSafeInteger(id) || id <= 0 || (decision !== "confirm" && decision !== "decline"))
    return NextResponse.json({ error: "Choose the proposal and the retailer's answer." }, { status: 400 });
  const gate = await bookkeepingGate(staff.distributorId);
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const p = (await getPool().query(
    "SELECT id, shop_id, invoice_id, amount, status FROM commitment_proposals WHERE id=$1 AND distributor_id=$2",
    [id, staff.distributorId])).rows[0];
  if (!p) return NextResponse.json({ error: "Proposal not found" }, { status: 404 });
  // Do-not-contact is never bypassed by handing over a device: if the
  // retailer withdrew permission, a staff-initiated in-person answer is
  // refused. They may re-grant permission themselves first.
  const perm = (await getPool().query(
    `SELECT ${NO_CONTACT_SQL} AS no_contact FROM shop_permissions p WHERE p.shop_id=$1`, [p.shop_id])).rows[0];
  if (perm?.no_contact)
    return NextResponse.json({ error: "This retailer asked not to be contacted. They must grant permission again themselves before answering a proposal." }, { status: 403 });
  // Both answers need the typed amount (confirm AND decline), so neither
  // can be recorded by a stray tap. It does not prove who typed it.
  const typed = String(body?.typedAmount ?? "").replace(/[^0-9০-৯]/g, "")
    .replace(/[০-৯]/g, (d: string) => String("০১২৩৪৫৬৭৮৯".indexOf(d)));
  if (!typed || Number(typed) !== Number(p.amount))
    return NextResponse.json({ error: "The amount typed does not match. Type the proposal amount to record the retailer's answer." }, { status: 400 });
  const r = await decideProposalAsRetailer(Number(p.shop_id), id, decision, "retailer-in-person");
  if (r.status < 300)
    await recordContact(staff.distributorId, Number(p.shop_id), Number(p.invoice_id), "in_person_decision", "staff:" + staff.id,
      decision === "confirm" ? "confirmed" : "declined", "retailer answered on staff device");
  return NextResponse.json(r, { status: r.status });
}
