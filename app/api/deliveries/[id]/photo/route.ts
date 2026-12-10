import { NextResponse } from "next/server";
import { readFileSync } from "node:fs";
import { getDeliveryById, listPromises, attachDeliveryPhoto } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import {
  isPng,
  MAX_EVIDENCE_PHOTO_BYTES,
  saveEvidencePhoto,
  evidencePhotoPath,
  evidencePhotoExists,
} from "@/lib/delivery-evidence";

export const runtime = "nodejs";

// Delivery photo (v0.15.0, Batch 4, audit J-P1-11): a photo attached
// to a recorded delivery, so the Two-Way Promise's fairness claim can
// be shown, not just stated.
//
// POST /api/deliveries/:id/photo — multipart form-data, field
// `photo`. PNG only, 5 MB max (the push snapshot is text-only and
// *.png is already excluded from the manifest, so a PNG upload can
// never break a push; the magic bytes are checked, not just the
// extension). The file lands in data/evidence/<id>.png — runtime data
// like the SQLite file, never a repo file — and the delivery row
// records the reference. Staff-only, same distributor as the promise
// (another distributor's delivery answers 404, like the confirm
// route). The delivery must already exist: the photo is attached
// after the delivery is recorded, never before.
// GET /api/deliveries/:id/photo — the PNG back, staff-only, same
// distributor. 404 when no photo is attached.
async function ownDelivery(req: Request, deliveryId: number) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return { error: session };
  const delivery = await getDeliveryById(deliveryId);
  if (!delivery) return { error: NextResponse.json({ error: "delivery not found" }, { status: 404 }) };
  const promise = (await listPromises(session.distributorId)).find((p) => p.id === delivery.promise_id);
  if (!promise) return { error: NextResponse.json({ error: "delivery not found" }, { status: 404 }) };
  return { session, delivery };
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const deliveryId = Number(id);
  if (!deliveryId) {
    return NextResponse.json({ error: "delivery id is required" }, { status: 400 });
  }
  const owned = await ownDelivery(req, deliveryId);
  if ("error" in owned) return owned.error;
  // CSRF (v0.19.0, F-11): attaching a photo is state-changing. The
  // guard lives in ownDelivery (shared with the read-only GET), so the
  // token check sits here, in POST only, after the guard passes.
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const form = await req.formData().catch(() => null);
  const file = form?.get("photo");
  if (!file || typeof file === "string") {
    return NextResponse.json({ error: "Attach a PNG photo (field `photo`)." }, { status: 400 });
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length === 0) {
    return NextResponse.json({ error: "The photo file is empty." }, { status: 400 });
  }
  if (bytes.length > MAX_EVIDENCE_PHOTO_BYTES) {
    return NextResponse.json({ error: "The photo must be 5 MB or smaller." }, { status: 400 });
  }
  if (!isPng(bytes)) {
    return NextResponse.json({ error: "The photo must be a PNG file." }, { status: 400 });
  }
  const ref = saveEvidencePhoto(deliveryId, bytes);
  await attachDeliveryPhoto(deliveryId, ref);
  return NextResponse.json(
    { deliveryId, photo: ref, message: "Photo evidence attached." },
    { status: 201 }
  );
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const deliveryId = Number(id);
  if (!deliveryId) {
    return NextResponse.json({ error: "delivery id is required" }, { status: 400 });
  }
  const owned = await ownDelivery(req, deliveryId);
  if ("error" in owned) return owned.error;
  if (!owned.delivery.evidence_photo_path || !evidencePhotoExists(deliveryId)) {
    return NextResponse.json({ error: "No photo attached to this delivery." }, { status: 404 });
  }
  const bytes = readFileSync(evidencePhotoPath(deliveryId));
  return new NextResponse(bytes as unknown as BodyInit, {
    status: 200,
    headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=3600" },
  });
}
