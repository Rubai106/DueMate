import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { readFileSync } from "node:fs";
import { getPool, withTx, type DeliveryRow } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";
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
  const delivery=(await getPool().query<DeliveryRow>(`SELECT d.* FROM deliveries d JOIN promises p ON p.id=d.promise_id
    JOIN invoices i ON i.id=p.invoice_id JOIN shops s ON s.id=i.shop_id WHERE d.id=$1 AND s.distributor_id=$2`,[deliveryId,session.distributorId])).rows[0];
  if(!delivery) return {error:NextResponse.json({error:"delivery not found"},{status:404})};
  return { session, delivery };
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const deliveryId = positiveInt(id) ?? 0;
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
  const bkGate = await bookkeepingGate(owned.session.distributorId);
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  const reader=req.body?.getReader();
  if(!reader) return NextResponse.json({error:"Attach a PNG"},{status:400});
  const chunks:Uint8Array[]=[];let total=0;
  for(;;) {
    const {done,value}=await reader.read(); if(done) break;
    total+=value.byteLength;
    if(total>MAX_EVIDENCE_PHOTO_BYTES+65536) {await reader.cancel();return NextResponse.json({error:"Photo is too large"},{status:413});}
    chunks.push(value);
  }
  const form=await new Response(Buffer.concat(chunks),{headers:{"content-type":req.headers.get("content-type")??""}}).formData().catch(()=>null);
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
    return NextResponse.json({ error: "The photo must be a valid non-interlaced PNG file within the image size limit." }, { status: 400 });
  }
  const ref="postgres/"+deliveryId;
  // v0.28.0 (AUTH-6): evidence is written once. The same photo again is a
  // retry and succeeds; a different one is refused, also when the original
  // is still a file from before photos moved into the database (GET prefers
  // the database row, so inserting one would hide it).
  const outcome=await withTx(async c=>{
    const row=(await c.query("SELECT evidence_photo_path FROM deliveries WHERE id=$1 FOR UPDATE",[deliveryId])).rows[0];
    const stored=(await c.query("SELECT png FROM delivery_photos WHERE delivery_id=$1",[deliveryId])).rows[0]?.png as Buffer|undefined;
    const kept=stored ?? (row?.evidence_photo_path && evidencePhotoExists(deliveryId) ? readFileSync(evidencePhotoPath(deliveryId)) : null);
    if(kept) return kept.equals(bytes) ? "same" : "different";
    await c.query("INSERT INTO delivery_photos(delivery_id,png) VALUES($1,$2)",[deliveryId,Buffer.from(bytes)]);
    await c.query("UPDATE deliveries SET evidence_type='photo',evidence_photo_path=$1 WHERE id=$2",[ref,deliveryId]);
    return "saved";
  });
  if(outcome==="different") return NextResponse.json({error:"This delivery already has a photo. Recorded evidence cannot be replaced."},{status:409});
  if(outcome==="same") return NextResponse.json({deliveryId,photo:ref,duplicate:true,message:"This photo is already attached."});
  return NextResponse.json(
    { deliveryId, photo: ref, message: "Photo evidence attached." },
    { status: 201 }
  );
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const deliveryId = positiveInt(id) ?? 0;
  if (!deliveryId) {
    return NextResponse.json({ error: "delivery id is required" }, { status: 400 });
  }
  const owned = await ownDelivery(req, deliveryId);
  if ("error" in owned) return owned.error;
  const durable=(await getPool().query("SELECT png FROM delivery_photos WHERE delivery_id=$1",[deliveryId])).rows[0];
  if (!durable && (!owned.delivery.evidence_photo_path || !evidencePhotoExists(deliveryId))) {
    return NextResponse.json({ error: "No photo attached to this delivery." }, { status: 404 });
  }
  const bytes = durable?.png ?? readFileSync(evidencePhotoPath(deliveryId));
  return new NextResponse(bytes as unknown as BodyInit, {
    status: 200,
    headers: { "Content-Type": "image/png", "Cache-Control": "private, no-store" },
  });
}
