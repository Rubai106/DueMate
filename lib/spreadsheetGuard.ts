// Spreadsheet import guards — pure functions, no node:* imports, safe in
// client components and node --test alike.
//
// Why this exists (v0.22.1 security gate): the workbook parser is
// SheetJS CE 0.20.3 from the official SheetJS CDN tarball (the npm
// registry copy of xlsx is frozen at 0.18.5, which carries
// CVE-2023-30533 prototype pollution and CVE-2024-22363 ReDoS; both are
// fixed upstream in 0.19.3 / 0.20.2). A patched parser still parses
// attacker-controlled bytes synchronously in the browser tab, so the
// input is bounded BEFORE parsing:
//   - compressed file size cap,
//   - for .xlsx (a zip): entry-count and total uncompressed-size caps
//     read from the zip central directory (zip-bomb guard),
//   - worksheet row/column caps checked from the sheet dimension and
//     again on the materialised array,
//   - SheetJS `sheetRows` so the parser itself stops at the row cap.
// There is no parse timeout: XLSX.read is synchronous and cannot be
// interrupted from the same thread, and moving it to a Web Worker
// would need a CSP worker-src change. The size/dimension bounds above
// are the isolation: worst-case work is capped before parsing starts.

export const IMPORT_LIMITS = {
  /** Compressed upload size cap for CSV and spreadsheet files. */
  maxFileBytes: 5 * 1024 * 1024,
  /** Data rows (including header) accepted from one sheet/CSV. */
  maxRows: 10_000,
  /** Columns accepted from one sheet/CSV. */
  maxCols: 32,
  /** Total uncompressed size cap for the zip inside an .xlsx. */
  maxUncompressedBytes: 64 * 1024 * 1024,
  /** Zip entry count cap for an .xlsx. */
  maxZipEntries: 512,
} as const;

export class ImportGuardError extends Error {}

const mb = (n: number) => `${Math.round(n / (1024 * 1024))} MB`;

export function assertImportFileSize(sizeBytes: number): void {
  if (!Number.isFinite(sizeBytes) || sizeBytes < 0) {
    throw new ImportGuardError("Could not read that file — try again.");
  }
  if (sizeBytes > IMPORT_LIMITS.maxFileBytes) {
    throw new ImportGuardError(
      `That file is too large to import (limit ${mb(IMPORT_LIMITS.maxFileBytes)}). ` +
        "Split it into smaller files, or export a CSV of the rows you need."
    );
  }
}

export interface ZipInfo {
  entries: number;
  totalUncompressedBytes: number;
}

/** Read entry count + total uncompressed size from a zip central
 *  directory without inflating anything. Returns null when the bytes
 *  are not a zip (e.g. a legacy .xls OLE file), and throws
 *  ImportGuardError when the central directory is malformed. */
export function zipInfo(bytes: Uint8Array): ZipInfo | null {
  // End Of Central Directory record: signature 0x06054b50, searched in
  // the last 64 KiB + 22 bytes (max comment length).
  const minPos = Math.max(0, bytes.length - (22 + 0xffff));
  let eocd = -1;
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (cdOffset + cdSize > bytes.length) {
    throw new ImportGuardError("That spreadsheet file looks damaged. Export it again and retry.");
  }
  let totalUncompressedBytes = 0;
  let pos = cdOffset;
  for (let n = 0; n < entries; n++) {
    // Central directory file header: signature 0x02014b50, uncompressed
    // size at +24, name/extra/comment lengths at +28/+30/+32.
    if (pos + 46 > bytes.length || view.getUint32(pos, true) !== 0x02014b50) {
      throw new ImportGuardError("That spreadsheet file looks damaged. Export it again and retry.");
    }
    totalUncompressedBytes += view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return { entries, totalUncompressedBytes };
}

/** Bound a workbook's bytes before the parser sees them. Only the two
 *  real workbook containers are accepted — .xlsx (zip, "PK\x03\x04")
 *  and legacy .xls (OLE2, D0 CF 11 E0) — so the parser's format
 *  sniffing never sees text/HTML/other payloads renamed to .xlsx. */
export function assertWorkbookBytes(bytes: Uint8Array): void {
  assertImportFileSize(bytes.byteLength);
  const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  const isOle = bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
  if (!isZip && !isOle) {
    throw new ImportGuardError(
      "That file is not a .xlsx or .xls workbook. Export the sheet again, or save it as CSV and import that."
    );
  }
  const info = zipInfo(bytes);
  if (!info) return; // legacy .xls (OLE) — the size cap is the bound
  if (info.entries > IMPORT_LIMITS.maxZipEntries) {
    throw new ImportGuardError(
      "That spreadsheet has too many parts to import safely. Export the first sheet as CSV and import that."
    );
  }
  if (info.totalUncompressedBytes > IMPORT_LIMITS.maxUncompressedBytes) {
    throw new ImportGuardError(
      `That spreadsheet expands to more than ${mb(IMPORT_LIMITS.maxUncompressedBytes)} unpacked, ` +
        "so it was not opened. Export the rows you need as CSV and import that."
    );
  }
}

/** Parse an A1-style sheet dimension ("A1:H1200") into row/col counts.
 *  Returns null for a missing/unparseable dimension. */
export function sheetDimensions(ref: string | undefined): { rows: number; cols: number } | null {
  if (!ref) return null;
  const m = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/i.exec(ref.trim());
  if (!m) return null;
  const col = (s: string) => [...s.toUpperCase()].reduce((a, ch) => a * 26 + (ch.charCodeAt(0) - 64), 0);
  const c1 = col(m[1]);
  const r1 = Number(m[2]);
  const c2 = m[3] ? col(m[3]) : c1;
  const r2 = m[4] ? Number(m[4]) : r1;
  return { rows: Math.abs(r2 - r1) + 1, cols: Math.abs(c2 - c1) + 1 };
}

export function assertSheetWithinLimits(ref: string | undefined): void {
  const dims = sheetDimensions(ref);
  if (!dims) return; // materialised-array check below still applies
  if (dims.rows > IMPORT_LIMITS.maxRows || dims.cols > IMPORT_LIMITS.maxCols) {
    throw new ImportGuardError(
      `That sheet is too big to import (${dims.rows} rows × ${dims.cols} columns; ` +
        `limit 10,000 rows × ${IMPORT_LIMITS.maxCols} columns). ` +
        "Split it into smaller files."
    );
  }
}

export function assertAoaWithinLimits(aoa: unknown[][]): void {
  if (aoa.length > IMPORT_LIMITS.maxRows) {
    throw new ImportGuardError(
      `That file has more than 10,000 rows. Split it into smaller files.`
    );
  }
  for (const row of aoa) {
    if (Array.isArray(row) && row.length > IMPORT_LIMITS.maxCols) {
      throw new ImportGuardError(
        `That file has more than ${IMPORT_LIMITS.maxCols} columns. Keep only the columns DueMate needs and retry.`
      );
    }
  }
}

// Minimal structural type for the SheetJS namespace, so this module
// does not statically import the parser (ImportPanel loads it on
// demand; tests pass the real module).
export interface SheetJsLike {
  read: (data: Uint8Array, opts: Record<string, unknown>) => {
    SheetNames: string[];
    Sheets: Record<string, { "!ref"?: string } | undefined>;
  };
  utils: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    sheet_to_json: (ws: any, opts: any) => unknown[][];
  };
}

/** Guarded workbook → array-of-arrays for the first sheet. Throws
 *  ImportGuardError with a user-facing message on any bound breach or
 *  unreadable file; never returns an unbounded array. */
export function workbookToAoa(XLSX: SheetJsLike, bytes: Uint8Array): unknown[][] {
  assertWorkbookBytes(bytes);
  let wb: ReturnType<SheetJsLike["read"]>;
  try {
    wb = XLSX.read(bytes, { type: "array", sheetRows: IMPORT_LIMITS.maxRows + 1 });
  } catch {
    throw new ImportGuardError(
      "Could not read that spreadsheet. Try a .xlsx or .xls file with one header row."
    );
  }
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) throw new ImportGuardError("That spreadsheet has no sheets to read.");
  assertSheetWithinLimits(ws["!ref"]);
  const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });
  assertAoaWithinLimits(aoa);
  return aoa;
}
