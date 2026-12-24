// Tesseract's words → draft rows, for a photo read on our own server (printed
// text). Handwriting comes back with table lines and half-read marks around
// the names ("| Jamal 32. হাতটি] Fee"); only the words that stand together as
// a name are kept, and a line that is not a ledger row is left out.
import { cleanShopName, khataDate, sameName, TOTAL_WORD } from "./khata.ts";

export interface OcrWord { text: string; conf: number; left: number; right: number; height: number }

/** Words by line, in reading order. */
export function tsvLines(tsv: string): OcrWord[][] {
  const lines = new Map<string, OcrWord[]>();
  for (const row of tsv.split("\n").slice(1)) {
    const c = row.split("\t");
    if (c.length < 12) continue;
    const text = c.slice(11).join("\t").trim(), conf = Number(c[10]);
    if (!text) continue;
    const key = `${c[2]}-${c[3]}-${c[4]}`, left = Number(c[6]) || 0;
    lines.set(key, [...(lines.get(key) ?? []), { text, conf: Number.isFinite(conf) && conf >= 0 ? conf : 0, left, right: left + (Number(c[8]) || 0), height: Number(c[9]) || 0 }]);
  }
  return [...lines.values()];
}

const letters = (s: string) => (s.match(/\p{L}/gu) ?? []).length;
const LABEL = /^(?:inv|invoice|bill|memo|no|tk|taka|bdt|date|due|shop|baki|paid|balance|total|(?:jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)|january|february|march|april|june|july|august|september|october|november|december|টাকা|তারিখ|দোকান|বাকি|জমা|মোট)$/i;
const latin = (s: string) => s.replace(/[০-৯]/g, (c) => String(c.charCodeAt(0) - 0x09e6));
/** A clean amount in one word, else 0. Half-read ones ("[650", "82৩৩") are 0. */
function amountIn(w: { text: string; conf: number }): number {
  const t = w.text.replace(/^৳/, "").replace(/(?:\/[-=]?|[.,])$/, "");
  if (w.conf < 50 || !(/^[\d,]+(?:\.\d{1,2})?$/.test(t) || /^[০-৯,]+$/.test(t))) return 0;
  const n = Number(latin(t).replace(/,/g, ""));
  return n > 31 && String(Math.floor(n)).length <= 6 ? n : 0;
}

/** The words that make the shop's name: neighbours with no number, table line
 *  or wide gap between them. Shaky scraps at either end are dropped. */
export function shopNameFromWords(line: OcrWord[]): { name: string; conf: number; from: number; to: number } {
  const heights = line.map((w) => w.height).filter((h) => h > 0).sort((a, b) => a - b), gap = 1.6 * (heights[Math.floor(heights.length / 2)] ?? 0);
  const runs: { word: string; conf: number; at: number }[][] = [[]];
  let end: number | null = null;
  for (const [at, w] of line.entries()) {
    if (end !== null && gap > 0 && w.left - end > gap) runs.push([]);
    for (const part of w.text.split(/\s+/)) {
      const word = cleanShopName(part);
      if (!word || /[0-9০-৯]/.test(word) || !letters(word) || LABEL.test(word)) { runs.push([]); continue; }
      runs[runs.length - 1].push({ word, conf: w.conf, at });
      if (/[|\]]$/.test(part)) runs.push([]);
    }
    end = w.right;
  }
  let best = { name: "", conf: 0, score: 0, from: 0, to: -1 };
  for (const run of runs) {
    const shaky = (x: { word: string; conf: number }) => x.conf < 30 || (letters(x.word) < 3 && x.conf < 70);
    while (run.length && shaky(run[0])) run.shift();
    while (run.length && shaky(run[run.length - 1])) run.pop();
    const n = run.reduce((a, x) => a + letters(x.word), 0), conf = n ? run.reduce((a, x) => a + x.conf * letters(x.word), 0) / n : 0;
    if (n >= 3 && conf >= 40 && n * conf > best.score) best = { name: run.map((x) => x.word).join(" "), conf: Math.round(conf), score: n * conf, from: run[0].at, to: run[run.length - 1].at };
  }
  return { name: best.name, conf: best.conf, from: best.from, to: best.to };
}

export interface LineDraft { shopName: string; number: string; amount: number; dueDate: string; confidence: number; uncertain: boolean; raw: string }

/** One line → a draft row, or null when it is not one. */
export function draftFromLine(line: OcrWord[], shopNames: string[]): LineDraft | null {
  const raw = line.map((w) => w.text).join(" ").replace(/\s+/g, " ").trim();
  if (raw.length <= 3) return null;
  const confs = line.map((w) => w.conf), confidence = Math.round(confs.reduce((a, b) => a + b, 0) / confs.length);
  const numberMatch = raw.match(/INV[-\s]?(\d+)/i), number = numberMatch ? `INV-${numberMatch[1]}` : "";
  const iso = /\b(\d{4}-\d{2}-\d{2})\b/.exec(raw)?.[1], dmy = /(?:^|[^\d/.])(\d{1,2}[/.]\d{1,2}[/.](?:\d{4}|\d{2}))(?![\d/.])/.exec(latin(raw))?.[1];
  const dueDate = khataDate(iso ?? dmy ?? "");
  // A phone number, a date or the bill number must never become the amount: a
  // marked amount (৳ / Tk) first, else the first clean one after the name (the
  // Baki column stands before Paid and Balance).
  // Digits before the name are the day; a misread day is not money.
  const marked = latin(raw).match(/[৳$]\s*([\d,]+(?:\.\d+)?)|(?:Tk|BDT)\s*([\d,]+(?:\.\d+)?)/i);
  const read = shopNameFromWords(line), after = read.name ? line.slice(read.to + 1) : line;
  const pool = after.some((w) => amountIn(w)) || !number ? after : line;
  const amount = (marked && Number((marked[1] ?? marked[2]).replace(/,/g, ""))) || pool.map(amountIn).find(Boolean) || 0;
  // A ledger row has a bill number, or a name with a day before it or money
  // after it. A heading or a sentence under the table has neither.
  const digits = (w: OcrWord) => (w.text.match(/[0-9০-৯]/g) ?? []).length;
  const day = line.slice(0, read.from).some((w) => digits(w) >= 4 && (/[/.\]]/.test(w.text) || digits(w) >= 5)), money = after.some((w) => digits(w) >= 2 && w.conf >= 50);
  const start = raw.replace(/^[^\p{L}\p{N}]+/u, "");
  if (!number && (TOTAL_WORD.test(start) || (!day && /খাতা|\bkhata\b/i.test(raw)) || !(marked || (read.name && (day || money || amount > 0))))) return null;
  // Only a whole name is matched to a shop in the list. Part of one ("Traders",
  // or nothing at all) used to pick a shop, and the bill landed on the wrong one.
  const own = sameName(read.name), exact = own ? shopNames.find((s) => sameName(s) === own) : undefined;
  return { shopName: exact ?? read.name, number, amount, dueDate, confidence, raw,
    uncertain: confidence < 60 || read.conf < 60 || !read.name || !amount || !dueDate || !number };
}
