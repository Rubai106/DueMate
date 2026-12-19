import { NextResponse } from "next/server";
import { requireRetailer } from "@/lib/retailer-links";
import { requireCsrf } from "@/lib/csrf";
import { shopWorkspace } from "@/lib/db";
import { bookkeepingGate } from "@/lib/workspace";
import { addDisputeEvidence, readCappedBody } from "@/lib/disputes";

export const runtime = "nodejs";

// v0.24.0 — the retailer adds an explanation or a photo to their own
// open dispute (their shop only). The body is read with a hard byte
// cap: a missing or understated Content-Length cannot buffer an
// unbounded upload.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const retailer = await requireRetailer(req);
  if (retailer instanceof Response) return retailer;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const ws = await shopWorkspace(retailer.shopId);
  const gate = ws ? await bookkeepingGate(ws.distributor_id) : { ok: false, status: 404, error: "shop not found" };
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const body = await readCappedBody(req);
  if (!body) return NextResponse.json({ error: "The photo is larger than 2 MB." }, { status: 413 });
  const type = req.headers.get("content-type") ?? "";
  let note = "", buf: Buffer | null = null;
  if (type.startsWith("multipart/form-data")) {
    const form = await new Response(body as BodyInit, { headers: { "content-type": type } }).formData().catch(() => null);
    if (!form) return NextResponse.json({ error: "Send the photo as form data." }, { status: 400 });
    note = String(form.get("note") ?? "");
    const file = form.get("photo");
    buf = file instanceof Blob ? Buffer.from(await file.arrayBuffer()) : null;
  } else {
    try { note = String(JSON.parse(body.toString("utf8"))?.note ?? ""); } catch { note = ""; }
  }
  const r = await addDisputeEvidence({ shopId: retailer.shopId }, Number((await params).id), note, buf);
  return NextResponse.json(r, { status: r.status });
}
