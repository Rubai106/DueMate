// Spreadsheet / CSV row parsing — pure functions, no node:* imports, so
// this module is safe to import from client components (ImportPanel) and
// from plain node --test alike. It is the single place that turns raw
// columns into draft ledger rows: CSV lines and XLSX sheets both come
// through here, and nothing is saved until the human confirms (see
// /api/import/confirm).

import { validatePromiseDate } from "./rules.ts";

/** True when a yyyy-mm-dd string is a real calendar date — the same
 *  round-trip check lib/rules.ts validatePromiseDate uses (regex +
 *  Date.UTC round-trip, so 2026-02-31 and 2026-13-01 fail instead of
 *  silently rolling over). validatePromiseDate also enforces its own
 *  bounds for promises (today-or-later, 90 days ahead); an import due
 *  date has no such bounds — an invoice due 120 days out is a real
 *  date, and an OVERDUE invoice (past due date) is exactly what a
 *  khata holds — so only the form/calendar errors count here. The
 *  "within 90 days" and "today or later" errors mean the date itself
 *  is real, which is all an import needs. */
export function isRealCalendarDate(iso: string): boolean {
  const err = validatePromiseDate(iso);
  if (err === null) return true;
  return (
    err.startsWith("promisedDate must be within") ||
    err.startsWith("promisedDate must be today or later")
  );
}

export interface DraftRow {
  shopName: string;
  number: string;
  amount: number;
  dueDate: string;
  confidence: number;
  uncertain: boolean;
  raw: string;
}

/** Amount from a cell: strips ৳, commas and Tk/BDT markers. */
export function parseAmountCell(value: unknown): number {
  if (typeof value === "number") return Number.isInteger(value) && value>0 && value<=2147483647?value:0;
  const n = Number(String(value ?? "").replace(/[০-৯]/g,ch=>String(ch.charCodeAt(0)-2534)).replace(/[৳,]/g, "").replace(/Tk|BDT/i, ""));
  return Number.isInteger(n) && n>0 && n<=2147483647 ? n : 0;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Excel stores dates as serial day numbers (1 = 1900-01-01). 25569 is the
 *  serial for the Unix epoch, so serial → ISO date is one subtraction. */
export function excelSerialToISO(serial: number): string {
  const ms = Math.round((serial - 25569) * 86400000);
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
}

/** Due date from a cell: ISO text, dd/mm/yyyy or dd.mm.yyyy text, an
 *  Excel serial number, or a JS Date. Anything else is "" (uncertain).
 *  An impossible calendar date (2026-02-31, 31/02/2026) is "" too —
 *  the Date constructor would silently roll it to March, so the
 *  round-trip check in isRealCalendarDate matters. */
export function parseDueDateCell(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === "number" && Number.isInteger(value) && value >= 20000 && value <= 80000) {
    return excelSerialToISO(value);
  }
  const s = String(value ?? "").trim();
  if (ISO_DATE.test(s)) return isRealCalendarDate(s) ? s : "";
  const m = s.match(/(\d{2})[/.](\d{2})[/.](\d{4})/);
  if (m) {
    const iso = `${m[3]}-${m[2]}-${m[1]}`;
    return isRealCalendarDate(iso) ? iso : "";
  }
  return "";
}

/** RFC4180-style CSV parser (v0.11.0, Phase 3 item 3d-i). A proper
 *  state machine over the whole text — never split-lines-first, so a
 *  quoted field may contain embedded commas, embedded newlines and
 *  doubled quotes ("") without breaking the row. Handles \r\n, \n and
 *  lone \r line endings; a quote that never closes just runs to the
 *  end of the text (lenient: the row is kept and flagged uncertain by
 *  the field checks, not dropped). Returns one string array per row;
 *  blank rows are dropped. */
export function parseCsvText(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let fieldStarted = false; // true once any character (or quote) began this field
  const endField = () => {
    row.push(field);
    field = "";
    fieldStarted = false;
  };
  const endRow = () => {
    endField();
    // Drop blank rows (a lone empty line, or a line of empty fields).
    if (row.some((c) => c !== "")) rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        // Doubled quote "" inside a quoted field is one literal quote;
        // a lone quote closes the field.
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        // Any other character — including commas and newlines — is
        // literal field content inside quotes.
        field += ch;
      }
      continue;
    }
    if (ch === '"' && !fieldStarted) {
      // An opening quote: only at the very start of a field (after
      // optional whitespace, which is trimmed below). A quote
      // mid-field is literal text.
      quoted = true;
      fieldStarted = true;
    } else if (ch === ",") {
      endField();
    } else if (ch === "\r") {
      // \r\n is one ending; a lone \r is also an ending.
      if (text[i + 1] === "\n") i++;
      endRow();
    } else if (ch === "\n") {
      endRow();
    } else if ((ch === " " || ch === "\t") && !fieldStarted && field === "") {
      // Leading whitespace before a field (or its quote) is skipped.
      continue;
    } else {
      field += ch;
      fieldStarted = true;
    }
  }
  // Trailing field/row when the text does not end with a newline.
  if (fieldStarted || field !== "" || row.length > 0) endRow();
  return rows;
}

/** Confidence is a heuristic, NOT a calibrated probability (v0.11.0,
 *  Phase 3 item 3d-ii): it scores only how complete and parseable
 *  one row is — 25 points each for a shop name, an invoice number, a
 *  valid positive amount and a parseable due date. A fully valid row
 *  scores 100; a row missing its amount scores 75, and so on. It
 *  says nothing about whether the row is TRUE — the human confirm
 *  gate is what checks that. The uncertain threshold is 60 (the same
 *  threshold the OCR route uses): a row is uncertain when any field
 *  is missing or invalid, or when its confidence falls below 60. */
export const IMPORT_CONFIDENCE_UNCERTAIN_BELOW = 60;

/** v0.21.2 (final audit): WHY a row needs checking, in plain words, so the
 *  review screen does not say "not sure (92% confident)" with no reason.
 *  The year hint catches the classic OCR slip of reading a date's year as
 *  the amount; it is a hint, not a refusal. */
export function rowProblems(r: { shopName: string; number: string; amount: number; dueDate: string; confidence: number }): string[] {
  const out: string[] = [];
  if (!r.shopName.trim()) out.push("no shop name");
  if (!r.number.trim()) out.push("no invoice number");
  if (!(r.amount > 0)) out.push("no amount");
  else if (Number.isInteger(r.amount) && r.amount >= 2000 && r.amount <= 2099) out.push("the amount looks like a year — check it");
  if (!r.dueDate) out.push("no due date");
  if (r.confidence < IMPORT_CONFIDENCE_UNCERTAIN_BELOW) out.push(`low reading confidence (${r.confidence}%)`);
  return out;
}

export function rowConfidence(
  shopName: string,
  number: string,
  amount: number,
  dueDate: string
): number {
  let score = 0;
  if (shopName) score += 25;
  if (number) score += 25;
  if (amount > 0) score += 25;
  if (dueDate) score += 25;
  return score;
}

function isHeaderRow(cols: string[]): boolean {
  return /shop|invoice|amount|due/i.test(cols[0] ?? "") && !/\d/.test(cols[1] ?? "");
}

function cellToString(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).trim();
}

/** Raw columns → draft rows. Accepts the output of parseCsvText (for
 *  CSV) or of XLSX.utils.sheet_to_json(ws, { header: 1 }) — each inner
 *  array is one row: shop, invoice number, amount, due date. Short rows
 *  are skipped, a header row is skipped, and anything unparseable is
 *  kept but flagged uncertain for the human to fix at the confirm
 *  step. Confidence is the completeness heuristic in rowConfidence —
 *  a fully valid row scores 100, a row missing its amount or with a
 *  bad date scores lower — never a flat 100. */
export function sheetRowsToDraftRows(rawRows: unknown[][]): DraftRow[] {
  const rows: DraftRow[] = [];
  for (const raw of rawRows) {
    if (!Array.isArray(raw)) continue;
    const cols = raw.map(cellToString);
    if (cols.length < 4) continue;
    if (isHeaderRow(cols)) continue;
    if (cols.every((c) => c === "")) continue;
    const amount = parseAmountCell(raw[2]);
    const dueDate = parseDueDateCell(raw[3]);
    const confidence = rowConfidence(cols[0], cols[1], amount, dueDate);
    const incomplete = !cols[0] || !cols[1] || !amount || !dueDate;
    rows.push({
      shopName: cols[0],
      number: cols[1].toUpperCase(),
      amount,
      dueDate,
      confidence,
      uncertain: incomplete || confidence < IMPORT_CONFIDENCE_UNCERTAIN_BELOW,
      raw: cols.join(", "),
    });
  }
  return rows;
}
