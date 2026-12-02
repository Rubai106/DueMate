import { NextResponse } from "next/server";
import { execFile } from "node:child_process";
import { writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { listShops } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";

export const runtime = "nodejs";

// Khata photo → draft rows. Real OCR (Tesseract, Bangla + English).
// Nothing is saved here — the human reviews every row, then confirms.
// Low-confidence or incomplete rows are flagged, never silently trusted.
//
// v0.11.16, tenant isolation (review P0): the shop-name matching
// below only ever sees the caller's distributor's shops, so another
// distributor's shop names never leak into the drafts.
export async function POST(req: Request) {
  const session = requireStaffUser(req);
  if (session instanceof Response) return session;
  const form = await req.formData().catch(() => null);
  const file = form?.get("photo");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "a photo file is required" }, { status: 400 });
  }
  const tmp = path.join(tmpdir(), `khata-${Date.now()}.png`);
  await writeFile(tmp, Buffer.from(await file.arrayBuffer()));

  const tsv = await new Promise<string>((resolve, reject) => {
    execFile(
      "tesseract",
      [tmp, "stdout", "-l", "ben+eng", "--psm", "6", "tsv"],
      { maxBuffer: 8 * 1024 * 1024 },
      (err, stdout) => (err ? reject(err) : resolve(stdout))
    );
  }).catch(() => null);
  await unlink(tmp).catch(() => {});
  if (tsv === null) {
    return NextResponse.json({ error: "OCR failed on this image" }, { status: 502 });
  }

  // Group words into lines, averaging Tesseract's confidence.
  const lines = new Map<string, { words: string[]; confs: number[] }>();
  const rows = tsv.split("\n").slice(1);
  for (const row of rows) {
    const c = row.split("\t");
    if (c.length < 12) continue;
    const [, , block, par, line, , , , , , conf, ...textParts] = c;
    const text = textParts.join("\t").trim();
    if (!text) continue;
    const key = `${block}-${par}-${line}`;
    const entry = lines.get(key) ?? { words: [], confs: [] };
    entry.words.push(text);
    const cf = Number(conf);
    if (Number.isFinite(cf) && cf >= 0) entry.confs.push(cf);
    lines.set(key, entry);
  }

  const shops = listShops(session.distributorId);
  const drafts = [...lines.values()]
    .map(({ words, confs }) => {
      const raw = words.join(" ").replace(/\s+/g, " ").trim();
      const numberMatch = raw.match(/INV[-\s]?(\d+)/i);
      const number = numberMatch ? `INV-${numberMatch[1]}` : "";
      const dateMatch = raw.match(/(\d{4})-(\d{2})-(\d{2})/) ?? raw.match(/(\d{2})[/.](\d{2})[/.](\d{4})/);
      let dueDate = "";
      if (dateMatch) {
        dueDate =
          dateMatch[1].length === 4
            ? `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`
            : `${dateMatch[3]}-${dateMatch[2]}-${dateMatch[1]}`;
      }
      // Amount extraction, hardened: a phone-number fragment (01XXXXXXXXX)
      // or a date piece must never become the amount. Prefer a number
      // marked with a currency sign (৳ / Tk / BDT); otherwise prefer a
      // comma-grouped or decimal amount; otherwise the largest number that
      // is not a phone fragment, not a date piece, and not the invoice
      // number itself.
      const cleaned = raw.replace(/01\d{9}/g, " ").replace(/\+?8801\d{9}/g, " ");
      const marked = cleaned.match(/[৳$]\s*([\d,]+(?:\.\d+)?)|(?:Tk|BDT)\s*([\d,]+(?:\.\d+)?)/i);
      const markedAmount = marked ? Number((marked[1] ?? marked[2]).replace(/,/g, "")) : 0;
      const numbers = (cleaned.replace(/,/g, "").match(/\d+(?:\.\d+)?/g) ?? [])
        .map(Number)
        .filter(
          (n) =>
            n !== Number(numberMatch?.[1]) &&
            String(Math.floor(n)).length <= 6 && // phone fragments are 9–11 digits
            !(dueDate && dueDate.replace(/-/g, "").includes(String(Math.floor(n))) && n > 31)
        );
      const grouped = (cleaned.match(/[\d,]{4,}(?:\.\d+)?/g) ?? [])
        .map((s) => Number(s.replace(/,/g, "")))
        .filter((n) => n > 31 && String(Math.floor(n)).length <= 6);
      const amount =
        markedAmount > 0
          ? markedAmount
          : grouped.length
            ? Math.max(...grouped)
            : numbers.length
              ? Math.max(...numbers.filter((n) => n > 31)) || 0
              : 0;
      let shopName = raw
        .replace(/INV[-\s]?\d+/i, "")
        .replace(/\d{4}-\d{2}-\d{2}/, "")
        .replace(/\d{2}[/.]\d{2}[/.]\d{4}/, "")
        .replace(/[\d,]+/g, "")
        .replace(/[—–|·:]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      const known = shops.find(
        (s) =>
          shopName.toLowerCase().includes(s.name.toLowerCase()) ||
          s.name.toLowerCase().includes(shopName.toLowerCase())
      );
      if (known) shopName = known.name;
      const confidence = confs.length ? Math.round(confs.reduce((a, b) => a + b, 0) / confs.length) : 0;
      return {
        shopName,
        number,
        amount,
        dueDate,
        confidence,
        uncertain: confidence < 60 || !amount || !dueDate || !number,
        raw,
      };
    })
    .filter((d) => d.raw.length > 3 && (d.amount > 0 || d.number));

  return NextResponse.json({ rows: drafts });
}
