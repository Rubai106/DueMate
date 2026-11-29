// Spreadsheet / CSV row parsing — pure functions, no node:* imports, so
// this module is safe to import from client components (ImportPanel) and
// from plain node --test alike. It is the single place that turns raw
// columns into draft ledger rows: CSV lines and XLSX sheets both come
// through here, and nothing is saved until the human confirms (see
// /api/import/confirm).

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
  if (typeof value === "number") return value;
  const n = Number(String(value ?? "").replace(/[৳,]/g, "").replace(/Tk|BDT/i, ""));
  return Number.isFinite(n) ? n : 0;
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
 *  Excel serial number, or a JS Date. Anything else is "" (uncertain). */
export function parseDueDateCell(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === "number" && Number.isInteger(value) && value >= 20000 && value <= 80000) {
    return excelSerialToISO(value);
  }
  const s = String(value ?? "").trim();
  if (ISO_DATE.test(s)) return s;
  const m = s.match(/(\d{2})[/.](\d{2})[/.](\d{4})/);
  if (m) {
    const iso = `${m[3]}-${m[2]}-${m[1]}`;
    return ISO_DATE.test(iso) && !Number.isNaN(new Date(iso + "T00:00:00Z").getTime()) ? iso : "";
  }
  return "";
}

function isHeaderRow(cols: string[]): boolean {
  return /shop|invoice|amount|due/i.test(cols[0] ?? "") && !/\d/.test(cols[1] ?? "");
}

function cellToString(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).trim();
}

/** Raw columns → draft rows. Accepts the output of a CSV line-split or of
 *  XLSX.utils.sheet_to_json(ws, { header: 1 }) — each inner array is one
 *  row: shop, invoice number, amount, due date. Short rows are skipped, a
 *  header row is skipped, and anything unparseable is kept but flagged
 *  uncertain for the human to fix at the confirm step. */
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
    rows.push({
      shopName: cols[0],
      number: cols[1].toUpperCase(),
      amount,
      dueDate,
      confidence: 100,
      uncertain: !cols[0] || !cols[1] || !amount || !dueDate,
      raw: cols.join(", "),
    });
  }
  return rows;
}
