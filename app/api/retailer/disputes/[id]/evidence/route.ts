import { NextResponse } from "next/server";
import { requireRetailer } from "@/lib/retailer-links";
import { requireCsrf } from "@/lib/csrf";
import { addDisputeEvidence, EVIDENCE_MAX_BYTES } from "@/lib/disputes";

export const runtime = "nodejs";

// v0.24.0 — the retailer adds an explanation or a photo to their own
// open dispute (their shop only).
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const retailer = await requireRetailer(req);
  if (retailer instanceof Response) return retailer;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  if (Number(req.headers.get("content-length") ?? 0) > EVIDENCE_MAX_BYTES + 64 * 1024)
    return NextResponse.json({ error: "The photo is larger than 2 MB." }, { status: 413 });
  const type = req.headers.get("content-type") ?? "";
  let note = "", buf: Buffer | null = null;
  if (type.startsWith("multipart/form-data")) {
    const form = await req.formData().catch(() => null);
    if (!form) return NextResponse.json({ error: "Send the photo as form data." }, { status: 400 });
    note = String(form.get("note") ?? "");
    const file = form.get("photo");
    buf = file instanceof Blob ? Buffer.from(await file.arrayBuffer()) : null;
  } else note = String((await req.json().catch(() => null))?.note ?? "");
  const r = await addDisputeEvidence({ shopId: retailer.shopId }, Number((await params).id), note, buf);
  return NextResponse.json(r, { status: r.status });
}
