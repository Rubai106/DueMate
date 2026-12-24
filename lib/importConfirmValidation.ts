// Server-side validation for POST /api/import/confirm (v0.22.2).
//
// The browser spreadsheet guards are only a first line of defence: a
// signed-in user can call this endpoint directly with any JSON body.
// This module therefore bounds the request before it reaches the
// database layer:
//
//   - request-body bytes are counted while streaming, before JSON
//     parsing (an oversized body is refused without being buffered or
//     parsed whole);
//   - at most 10,000 rows, matching the client import limit;
//   - only the documented fields, with strict JSON types and bounded
//     string lengths, so malformed objects cannot be coerced into
//     ledger data or stored in import-batch outcomes.
//
// Domain problems that the import report has always handled per row
// (a non-positive amount, an impossible calendar date, a duplicate
// invoice number) still flow through to confirmImportAtomic and are
// reported as row outcomes. Structural problems — wrong types,
// unsupported fields, overlong strings, too many rows, an oversized
// body — reject the whole request before any database write.

export const IMPORT_CONFIRM_LIMITS = {
  /**
   * 16 MiB. A legitimate 10,000-row confirm payload is normally about
   * 1–2 MiB; the headroom covers long Bangla shop names (multi-byte
   * UTF-8) at the field limits below without letting a direct API
   * caller force unbounded buffering/parsing.
   */
  maxBodyBytes: 16 * 1024 * 1024,
  maxRows: 10_000,
  /**
   * shops.name / invoices.number are unbounded TEXT in Postgres, so
   * these are application limits, chosen generously above real shop
   * names and invoice references (seed/demo/import data is far below
   * them) while keeping stored outcomes and warnings bounded.
   */
  maxShopNameChars: 200,
  maxInvoiceNumberChars: 100,
  /** import_batches.source_name has CHECK (length(source_name) <= 200). */
  maxSourceNameChars: 200,
  /** invoices.amount is a Postgres INTEGER. */
  maxAmount: 2_147_483_647,
} as const;

export type ImportSourceKind = "csv" | "xlsx" | "photo" | "manual";

export interface ImportConfirmRowInput {
  shopName: string;
  number: string;
  amount: number;
  dueDate: string;
  /** Used only when the row creates a new shop. */
  phone?: string;
  uncertain?: boolean;
  /** Khata photo only. What the page says was already paid: recorded as cash
   *  that waits for the owner, never as received money. */
  paid?: number;
  /** Khata photo only: kept with the bill as what the page said. */
  khataDate?: string;
  khataBalance?: number;
  note?: string;
}

export interface ValidatedImportConfirmRequest {
  rows: ImportConfirmRowInput[];
  sourceKind: ImportSourceKind;
  sourceName: string;
  uncheckedRows: number;
}

export class ImportRequestValidationError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "ImportRequestValidationError";
    this.status = status;
  }
}

const TOP_LEVEL_FIELDS = new Set(["rows", "sourceKind", "sourceName"]);
const ROW_FIELDS = new Set([
  "shopName",
  "number",
  "amount",
  "dueDate",
  "phone",
  "uncertain",
  "confidence",
]);
const KHATA_FIELDS = ["paid", "khataDate", "khataBalance", "note"];
const SOURCE_KINDS = new Set<string>(["csv", "xlsx", "photo", "manual"]);
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

function fail(message: string, status = 400): never {
  throw new ImportRequestValidationError(message, status);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertOnlyFields(
  value: Record<string, unknown>,
  allowed: Set<string>,
  label: string
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) fail(`${label} has an unsupported field: ${key}`);
  }
}

function charCount(value: string): number {
  return [...value].length;
}

function validateBoundedString(
  value: unknown,
  label: string,
  maxChars: number,
  { required = true }: { required?: boolean } = {}
): string {
  if (typeof value !== "string") fail(`${label} must be text`);
  if (charCount(value) > maxChars) {
    fail(`${label} is too long (limit ${maxChars} characters) — nothing was saved`);
  }
  if (CONTROL_CHARS.test(value)) fail(`${label} contains unsupported control characters`);
  if (required && value.trim().length === 0) fail(`${label} is required`);
  return value;
}

const wholeTaka = (v: unknown, label: string): number => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > IMPORT_CONFIRM_LIMITS.maxAmount) fail(`${label} must be a whole number of taka`);
  return v;
};

export function validateImportRows(value: unknown, khata = true): ImportConfirmRowInput[] {
  const allowed = khata ? new Set([...ROW_FIELDS, ...KHATA_FIELDS]) : ROW_FIELDS;
  if (!Array.isArray(value)) fail("rows must be a list");
  if (value.length === 0) fail("rows are required");
  if (value.length > IMPORT_CONFIRM_LIMITS.maxRows) {
    fail(
      `That import has ${value.length} rows (limit ${IMPORT_CONFIRM_LIMITS.maxRows.toLocaleString("en-US")}). ` +
        "Split it into smaller files — nothing was saved.",
      413
    );
  }

  return value.map((row, index) => {
    const label = `Row ${index + 1}`;
    if (!isPlainObject(row)) fail(`${label} must be an object`);
    assertOnlyFields(row, allowed, label);

    // Empty shop/invoice/date values are domain-invalid rows, not
    // structural abuse: confirmImportAtomic reports them per row and
    // saves the valid rows, as the import report has always done.
    const shopName = validateBoundedString(
      row.shopName,
      `${label} shop name`,
      IMPORT_CONFIRM_LIMITS.maxShopNameChars,
      { required: false }
    );
    const number = validateBoundedString(
      row.number,
      `${label} invoice number`,
      IMPORT_CONFIRM_LIMITS.maxInvoiceNumberChars,
      { required: false }
    );

    if (typeof row.amount !== "number" || !Number.isFinite(row.amount)) {
      fail(`${label} amount must be a number`);
    }

    const dueDate = validateBoundedString(row.dueDate, `${label} due date`, 10, {
      required: false,
    });

    const phone = row.phone === undefined ? "" : validateBoundedString(row.phone, `${label} mobile number`, 30, { required: false }).trim();

    if (row.uncertain !== undefined && typeof row.uncertain !== "boolean") {
      fail(`${label} uncertain flag must be true or false`);
    }
    // OCR/import review metadata. It is validated and then stripped;
    // it never reaches the ledger or the recorded batch outcomes.
    if (
      row.confidence !== undefined &&
      (typeof row.confidence !== "number" ||
        !Number.isFinite(row.confidence) ||
        row.confidence < 0 ||
        row.confidence > 100)
    ) {
      fail(`${label} confidence must be a number from 0 to 100`);
    }

    const paid = row.paid === undefined ? 0 : wholeTaka(row.paid, `${label} paid`);
    const khataBalance = row.khataBalance === undefined ? undefined : wholeTaka(row.khataBalance, `${label} balance`);
    const khataDate = row.khataDate === undefined ? "" : validateBoundedString(row.khataDate, `${label} khata date`, 10, { required: false });
    const note = row.note === undefined ? "" : validateBoundedString(row.note, `${label} note`, 700, { required: false }).trim();

    return {
      ...(paid ? { paid } : {}), ...(khataDate ? { khataDate } : {}), ...(khataBalance === undefined ? {} : { khataBalance }), ...(note ? { note } : {}),
      shopName,
      number,
      amount: row.amount,
      dueDate,
      ...(phone ? { phone } : {}),
      ...(row.uncertain === undefined ? {} : { uncertain: row.uncertain }),
    };
  });
}

export function validateImportConfirmBody(value: unknown): ValidatedImportConfirmRequest {
  if (!isPlainObject(value)) fail("Import request must be a JSON object");
  assertOnlyFields(value, TOP_LEVEL_FIELDS, "Import request");

  const rows = validateImportRows(value.rows, value.sourceKind === "photo");

  let sourceKind: ImportSourceKind = "manual";
  if (value.sourceKind !== undefined) {
    if (typeof value.sourceKind !== "string" || !SOURCE_KINDS.has(value.sourceKind)) {
      fail("sourceKind is not supported");
    }
    sourceKind = value.sourceKind as ImportSourceKind;
  }

  const sourceName =
    value.sourceName === undefined
      ? ""
      : validateBoundedString(
          value.sourceName,
          "Source file name",
          IMPORT_CONFIRM_LIMITS.maxSourceNameChars,
          { required: false }
        );

  return {
    rows,
    sourceKind,
    sourceName,
    uncheckedRows: rows.filter((row) => row.uncertain === true).length,
  };
}

async function readBodyWithByteLimit(req: Request): Promise<Uint8Array> {
  const declared = req.headers.get("content-length");
  if (declared !== null) {
    if (!/^\d+$/.test(declared.trim())) fail("Content-Length is invalid");
    if (Number(declared) > IMPORT_CONFIRM_LIMITS.maxBodyBytes) {
      fail("Import request is too large — nothing was saved", 413);
    }
  }

  if (!req.body) fail("Import request body is required");

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > IMPORT_CONFIRM_LIMITS.maxBodyBytes) {
        await reader.cancel().catch(() => undefined);
        fail("Import request is too large — nothing was saved", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * Read and validate an import-confirm request. The byte cap is
 * enforced while streaming and before JSON parsing; structural
 * validation completes before the caller touches the database.
 */
export async function parseImportConfirmRequest(
  req: Request
): Promise<ValidatedImportConfirmRequest> {
  const contentType = (req.headers.get("content-type") ?? "")
    .split(";", 1)[0]
    .trim()
    .toLowerCase();
  if (contentType !== "application/json") {
    fail("Import request must use application/json", 415);
  }

  const bytes = await readBodyWithByteLimit(req);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    fail("Import request must be valid UTF-8 JSON");
  }

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    fail("Import request must be valid JSON");
  }
  return validateImportConfirmBody(body);
}
