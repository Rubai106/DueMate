import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";
import { addDisputeEvidence, readCappedBody } from "@/lib/disputes";

export const runtime = "nodejs";

// v0.24.0 — staff attach a photo (PNG/JPEG, ≤ 2 MB, type sniffed from
// the bytes) with an optional note, as multipart/form-data. The body
// is read with a hard byte cap: a missing or understated
// Content-Length cannot buffer an unbounded upload.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const staff = await requireStaffUser(req);
  if (staff instanceof Response) return staff;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const gate = await bookkeepingGate(staff.distributorId);
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const body = await readCappedBody(req);
  if (!body) return NextResponse.json({ error: "The photo is larger than 2 MB." }, { status: 413 });
  const form = await new Response(body as BodyInit, { headers: { "content-type": req.headers.get("content-type") ?? "" } }).formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "Send the photo as form data." }, { status: 400 });
  const file = form.get("photo");
  const buf = file instanceof Blob ? Buffer.from(await file.arrayBuffer()) : null;
  const r = await addDisputeEvidence({ tenant: staff.distributorId, actor: `staff:${staff.id}` }, Number((await params).id), String(form.get("note") ?? ""), buf);
  return NextResponse.json(r, { status: r.status });
}
