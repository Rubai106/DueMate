import { crc32, inflateSync } from "node:zlib";
// Delivery evidence (v0.15.0, Batch 4, audit J-P1-11): the Two-Way
// Promise's fairness claim rests on evidence that can be evidenced.
// Before this, evidence was one free-text input ("note or photo
// reference") with no type, no upload and no verification.
//
// What a delivery carries now:
// - A REQUIRED structured note — what was delivered, how many, in
//   what condition — stored as JSON in the deliveries.evidence
//   column. Old rows keep their free text; the display falls back to
//   showing it as a legacy note.
// - An evidence TYPE (note | photo). A photo delivery additionally
//   carries a PNG photo, uploaded after the delivery is recorded and
//   stored as a local file under data/evidence/<delivery-id>.png with
//   the path in deliveries.evidence_photo_path. Photos are runtime
//   data like the SQLite file itself: they live outside the pushed
//   tree (the push manifest excludes *.png), and the serving route is
//   staff-only, same-distributor — never a public file.
// - A delivery with neither a note nor a photo is flagged "No
//   evidence recorded" wherever deliveries render.
//
// Photo rules (deliberate, demo-safe): PNG only — the push snapshot
// is text-only and *.png is already excluded from the manifest, so a
// PNG upload can never break a push the way another image format
// could. 5 MB max. Magic bytes are checked, not just the extension.
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";

export interface EvidenceNote {
  what: string;
  qty: string;
  condition: string;
}

/** PNG only, 5 MB — see the module header for why. */
export const MAX_EVIDENCE_PHOTO_BYTES = 5 * 1024 * 1024;

/** The three fields a delivery note must carry. */
export function validateEvidenceNote(input: unknown): { ok: true; note: EvidenceNote } | { ok: false; error: string } {
  const note = (input ?? {}) as Partial<EvidenceNote>;
  const what = String(note.what ?? "").trim();
  const qty = String(note.qty ?? "").trim();
  const condition = String(note.condition ?? "").trim();
  if (!what) return { ok: false, error: "Say what was delivered." };
  if (!qty) return { ok: false, error: "Say how many were delivered." };
  if (!condition) return { ok: false, error: "Say what condition the goods were in." };
  return { ok: true, note: { what, qty, condition } };
}

/** The note as stored in deliveries.evidence. */
export function formatEvidenceNote(note: EvidenceNote): string {
  return JSON.stringify({ what: note.what, qty: note.qty, condition: note.condition });
}

/** Parse a stored note. Returns null for legacy free-text evidence
 *  (rows written before the structured note existed) — the display
 *  shows those as a legacy note instead of failing. */
export function parseEvidenceNote(evidence: string): EvidenceNote | null {
  try {
    const parsed = JSON.parse(evidence) as Partial<EvidenceNote>;
    if (typeof parsed !== "object" || parsed === null) return null;
    const checked = validateEvidenceNote(parsed);
    return checked.ok ? checked.note : null;
  } catch {
    return null;
  }
}

/** One line for display: "50 cartons of rice · 50 · Good condition". */
export function evidenceNoteLine(note: EvidenceNote): string {
  return `${note.qty} × ${note.what} — ${note.condition}`;
}

export type EvidenceKind = "note" | "photo" | "legacy" | "none";

export interface EvidenceSummary {
  kind: EvidenceKind;
  /** Display text for the note/legacy case; "" otherwise. */
  text: string;
  /** True when a photo file is attached. */
  hasPhoto: boolean;
}

/** What a delivery row shows on the promise: its structured note, its
 *  photo reference, its legacy free text — or the honest flag that
 *  nothing was recorded. */
export function evidenceSummary(delivery: {
  evidence: string;
  evidence_type?: string;
  evidence_photo_path?: string;
}): EvidenceSummary {
  const hasPhoto = Boolean((delivery.evidence_photo_path ?? "").trim());
  const note = parseEvidenceNote(delivery.evidence ?? "");
  if (note) {
    return { kind: delivery.evidence_type === "photo" ? "photo" : "note", text: evidenceNoteLine(note), hasPhoto };
  }
  const legacy = (delivery.evidence ?? "").trim();
  if (legacy) return { kind: "legacy", text: legacy, hasPhoto };
  if (hasPhoto) return { kind: "photo", text: "", hasPhoto };
  return { kind: "none", text: "", hasPhoto: false };
}

/** PNG magic bytes — the file must BE a PNG, not just end in .png. */
export function isPng(bytes: Uint8Array): boolean {
  const file=Buffer.from(bytes);
  if(file.length<45 || file.length>MAX_EVIDENCE_PHOTO_BYTES || file.subarray(0,8).toString("hex")!=="89504e470d0a1a0a") return false;
  const data:Buffer[]=[];
  let scanBytes=0,height=0;
  for(let offset=8;offset+12<=file.length;){
    const size=file.readUInt32BE(offset), end=offset+8+size;
    if(end+4>file.length || crc32(file.subarray(offset+4,end))!==file.readUInt32BE(end)) return false;
    const kind=file.toString("ascii",offset+4,offset+8), payload=file.subarray(offset+8,end);
    if(offset===8 && kind!=="IHDR") return false;
    if(kind==="IHDR"){
      if(offset!==8 || size!==13) return false;
      const width=payload.readUInt32BE(0);height=payload.readUInt32BE(4);
      const channels:Record<number,number>={0:1,2:3,3:1,4:2,6:4};
      const validDepth:Record<number,number[]>={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};
      if(!width || !height || !validDepth[payload[9]]?.includes(payload[8]) || payload[10] || payload[11] || payload[12]) return false;
      scanBytes=1+Math.ceil(width*channels[payload[9]]*payload[8]/8);
      if(scanBytes*height>32*1024*1024) return false;
    }
    if(kind==="IDAT") data.push(payload);
    if(kind==="IEND"){
      if(size || end+4!==file.length || !data.length) return false;
      try {
        const pixels=inflateSync(Buffer.concat(data),{maxOutputLength:scanBytes*height});
        if(pixels.length!==scanBytes*height) return false;
        for(let row=0;row<height;row++) if(pixels[row*scanBytes]>4) return false;
        return true;
      } catch {return false;}
    }
    offset=end+4;
  }
  return false;
}

/** Where photos live. `DUEMATE_EVIDENCE_DIR` overrides the default
 *  (<repo>/data) — tests point it at a temp dir so no test photo ever
 *  lands in the work tree, and a deploy can point it at a persistent
 *  disk. The files themselves are data/evidence/<id>.png. */
export function evidenceBaseDir(): string {
  return process.env.DUEMATE_EVIDENCE_DIR ?? path.join(process.cwd(), "data");
}

/** Where a delivery's photo lives. `baseDir` is the repo root
 *  (tests pass a temp dir); the file itself is data/evidence/<id>.png. */
export function evidencePhotoPath(deliveryId: number, baseDir: string = evidenceBaseDir()): string {
  return path.join(baseDir, "evidence", `${deliveryId}.png`);
}

/** The reference stored in deliveries.evidence_photo_path. */
export function evidencePhotoRef(deliveryId: number): string {
  return `evidence/${deliveryId}.png`;
}

export function saveEvidencePhoto(deliveryId: number, bytes: Uint8Array, baseDir: string = evidenceBaseDir()): string {
  const dir = path.join(baseDir, "evidence");
  mkdirSync(dir, { recursive: true });
  writeFileSync(evidencePhotoPath(deliveryId, baseDir), bytes);
  return evidencePhotoRef(deliveryId);
}

export function evidencePhotoExists(deliveryId: number, baseDir: string = evidenceBaseDir()): boolean {
  return existsSync(evidencePhotoPath(deliveryId, baseDir));
}
