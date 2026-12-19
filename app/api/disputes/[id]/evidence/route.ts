import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { addDisputeEvidence, EVIDENCE_MAX_BYTES } from "@/lib/disputes";

export const runtime = "nodejs";

// v0.24.0 — staff attach a photo (PNG/JPEG, ≤ 2 MB, type sniffed from
// the bytes) with an optional note, as multipart/form-data.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const staff = await requireStaffUser(req);
  if (staff instanceof Response) return staff;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  if (Number(req.headers.get("content-length") ?? 0) > EVIDENCE_MAX_BYTES + 64 * 1024)
    return NextResponse.json({ error: "The photo is larger than 2 MB." }, { status: 413 });
  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "Send the photo as form data." }, { status: 400 });
  const file = form.get("photo");
  const buf = file instanceof Blob ? Buffer.from(await file.arrayBuffer()) : null;
  const r = await addDisputeEvidence({ tenant: staff.distributorId, actor: `staff:${staff.id}` }, Number((await params).id), String(form.get("note") ?? ""), buf);
  return NextResponse.json(r, { status: r.status });
}
