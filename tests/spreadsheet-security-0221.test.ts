// v0.22.1 security gate: spreadsheet parser hardening.
//
// The parser is SheetJS CE 0.20.3 from the official SheetJS CDN
// tarball (package.json pins the exact tarball URL; package-lock.json
// pins its sha512 integrity). The npm registry copy xlsx@0.18.5 is
// vulnerable to CVE-2023-30533 (prototype pollution, fixed 0.19.3)
// and CVE-2024-22363 (ReDoS, fixed 0.20.2) and must never come back.
// These tests pin the version, the import bounds in
// lib/spreadsheetGuard.ts, and end-to-end compatibility with synthetic
// distributor workbooks (English + Bangla headers).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as XLSX from "xlsx";
import {
  IMPORT_LIMITS,
  ImportGuardError,
  assertImportFileSize,
  assertWorkbookBytes,
  assertSheetWithinLimits,
  assertAoaWithinLimits,
  sheetDimensions,
  zipInfo,
  workbookToAoa,
} from "../lib/spreadsheetGuard.ts";
import { detectColumnMap, sheetRowsToDraftRows } from "../lib/importRows.ts";

function workbookBytes(aoa: unknown[][], bookType: "xlsx" | "xls" = "xlsx"): Uint8Array {
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Invoices");
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType }) as ArrayBuffer);
}

test("parser is SheetJS 0.20.3 from the official CDN tarball, integrity-pinned", () => {
  assert.equal(XLSX.version, "0.20.3");
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.dependencies.xlsx, "https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz");
  const lock = JSON.parse(readFileSync(new URL("../package-lock.json", import.meta.url), "utf8"));
  const entry = lock.packages["node_modules/xlsx"];
  assert.equal(entry.version, "0.20.3");
  assert.equal(entry.resolved, "https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz");
  assert.match(entry.integrity, /^sha512-/);
  // No vulnerable registry copy anywhere in the tree.
  for (const [path, info] of Object.entries<any>(lock.packages)) {
    if (path.endsWith("node_modules/xlsx")) assert.notEqual(info.version, "0.18.5", path);
    if (path.endsWith("node_modules/postcss")) {
      const [maj, min, pat] = info.version.split(".").map(Number);
      assert.ok(maj > 8 || (maj === 8 && (min > 5 || (min === 5 && pat >= 23))), `postcss ${info.version} at ${path}`);
    }
  }
});

test("synthetic distributor workbook (English headers) imports end to end", () => {
  const bytes = workbookBytes([
    ["Shop", "Invoice", "Amount", "Due date"],
    ["Rahela Store", "INV-301", 12500, "2026-12-05"],
    ["Karim Traders", "INV-302", 8200, "2026-12-10"],
  ]);
  const aoa = workbookToAoa(XLSX, bytes);
  const rows = sheetRowsToDraftRows(aoa, detectColumnMap(aoa));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].shopName, "Rahela Store");
  assert.equal(rows[0].amount, 12500);
  assert.equal(rows[1].number, "INV-302");
});

test("synthetic distributor workbook (Bangla headers + Bangla digits) imports", () => {
  const bytes = workbookBytes([
    ["দোকান", "চালান নম্বর", "টাকা", "তারিখ"],
    ["রহেলা স্টোর", "INV-401", "১২,৫০০", "2026-12-05"],
    ["করিম ট্রেডার্স", "INV-402", 8200, "10/12/2026"],
  ]);
  const aoa = workbookToAoa(XLSX, bytes);
  const rows = sheetRowsToDraftRows(aoa, detectColumnMap(aoa));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].shopName, "রহেলা স্টোর");
  assert.equal(rows[0].amount, 12500);
  assert.equal(rows[1].dueDate, "2026-12-10");
});

test("legacy .xls workbook still imports", () => {
  const bytes = workbookBytes(
    [
      ["Shop", "Invoice", "Amount", "Due date"],
      ["Alam Store", "INV-501", 5000, "2026-12-05"],
    ],
    "xls"
  );
  const aoa = workbookToAoa(XLSX, bytes);
  const rows = sheetRowsToDraftRows(aoa, detectColumnMap(aoa));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].shopName, "Alam Store");
});

test("malformed workbook bytes are rejected with a user message, not a crash", () => {
  const junk = new TextEncoder().encode("this is not a spreadsheet at all, just text".repeat(50));
  assert.throws(() => workbookToAoa(XLSX, junk), ImportGuardError);
  const truncated = workbookBytes([["Shop"], ["A"]]).slice(0, 40);
  assert.throws(() => workbookToAoa(XLSX, truncated), ImportGuardError);
  assert.throws(() => workbookToAoa(XLSX, new Uint8Array(0)), ImportGuardError);
});

test("prototype-pollution payloads do not pollute Object.prototype", () => {
  // Crafted sheet whose headers/cells carry __proto__ / constructor
  // keys — the CVE-2023-30533 shape. Parsing + column mapping + draft
  // rows must leave Object.prototype untouched.
  const bytes = workbookBytes([
    ["__proto__", "constructor", "prototype", "Shop", "Invoice", "Amount", "Due date"],
    [{ polluted: "yes" }, "x", "y", "Evil Store", "INV-666", 100, "2026-12-05"],
    ["__proto__[polluted]", "a", "b", "Evil Store 2", "INV-667", 200, "2026-12-06"],
  ]);
  const aoa = workbookToAoa(XLSX, bytes);
  const rows = sheetRowsToDraftRows(aoa, detectColumnMap(aoa));
  assert.ok(rows.length >= 1);
  assert.equal(({} as any).polluted, undefined);
  assert.equal((Object.prototype as any).polluted, undefined);
});

test("file-size limit is explicit and enforced before parsing", () => {
  assert.doesNotThrow(() => assertImportFileSize(IMPORT_LIMITS.maxFileBytes));
  assert.throws(() => assertImportFileSize(IMPORT_LIMITS.maxFileBytes + 1), /too large/);
  const big = new Uint8Array(IMPORT_LIMITS.maxFileBytes + 1);
  assert.throws(() => workbookToAoa(XLSX, big), /too large/);
});

test("zip-bomb guard: uncompressed size and entry count are capped from the central directory", () => {
  // Hand-built minimal zip: one central-directory entry claiming a
  // huge uncompressed size. The guard must reject without inflating.
  const makeZip = (entries: number, uncompressedEach: number) => {
    const cdEntry = 46;
    const prefix = 4; // PK\x03\x04 local-header signature
    const buf = new Uint8Array(prefix + entries * cdEntry + 22);
    const view = new DataView(buf.buffer);
    view.setUint32(0, 0x04034b50, true);
    for (let i = 0; i < entries; i++) {
      view.setUint32(prefix + i * cdEntry, 0x02014b50, true);
      view.setUint32(prefix + i * cdEntry + 24, uncompressedEach, true);
    }
    const eocd = prefix + entries * cdEntry;
    view.setUint32(eocd, 0x06054b50, true);
    view.setUint16(eocd + 8, entries, true);
    view.setUint16(eocd + 10, entries, true);
    view.setUint32(eocd + 12, entries * cdEntry, true);
    view.setUint32(eocd + 16, prefix, true);
    return buf;
  };
  const bomb = makeZip(1, IMPORT_LIMITS.maxUncompressedBytes + 1);
  assert.deepEqual(zipInfo(bomb), { entries: 1, totalUncompressedBytes: IMPORT_LIMITS.maxUncompressedBytes + 1 });
  assert.throws(() => assertWorkbookBytes(bomb), /expands to more than/);
  const many = makeZip(IMPORT_LIMITS.maxZipEntries + 1, 10);
  assert.throws(() => assertWorkbookBytes(many), /too many parts/);
  const fine = makeZip(3, 1024);
  assert.doesNotThrow(() => assertWorkbookBytes(fine));
  // Non-zip bytes (legacy .xls shape) pass the zip guard; size cap applies.
  assert.equal(zipInfo(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3, 4])), null);
});

test("row/column limits: sheet dimension and materialised array", () => {
  assert.deepEqual(sheetDimensions("A1:H1200"), { rows: 1200, cols: 8 });
  assert.deepEqual(sheetDimensions("B2"), { rows: 1, cols: 1 });
  assert.equal(sheetDimensions(undefined), null);
  assert.doesNotThrow(() => assertSheetWithinLimits(`A1:D${IMPORT_LIMITS.maxRows}`));
  assert.throws(() => assertSheetWithinLimits(`A1:D${IMPORT_LIMITS.maxRows + 1}`), /too big/);
  assert.throws(() => assertSheetWithinLimits("A1:ZZ10"), /too big/);
  assert.throws(
    () => assertAoaWithinLimits(Array.from({ length: IMPORT_LIMITS.maxRows + 1 }, () => ["x"])),
    /more than/
  );
  assert.throws(
    () => assertAoaWithinLimits([Array.from({ length: IMPORT_LIMITS.maxCols + 1 }, () => "x")]),
    /columns/
  );
});

test("oversized sheet is rejected fast (resource-exhaustion bound)", () => {
  // 20k rows x 4 cols of small cells: under the file-size cap, over the
  // row cap. sheetRows bounds the parse; the dimension check rejects.
  const aoa: unknown[][] = [["Shop", "Invoice", "Amount", "Due date"]];
  for (let i = 0; i < IMPORT_LIMITS.maxRows + 5000; i++) {
    aoa.push([`Shop ${i}`, `INV-${i}`, 100, "2026-12-05"]);
  }
  const bytes = workbookBytes(aoa);
  assert.ok(bytes.byteLength < IMPORT_LIMITS.maxFileBytes, "fixture must pass the size cap");
  const t0 = Date.now();
  assert.throws(() => workbookToAoa(XLSX, bytes), ImportGuardError);
  assert.ok(Date.now() - t0 < 10_000, "rejection must be fast");
});

test("pathological cell text does not hang the parser (ReDoS bound)", () => {
  // Long repetitive strings in every cell — the CVE-2024-22363 shape
  // was regex backtracking on crafted input. Patched parser + caps
  // must finish quickly.
  const nasty = "a".repeat(5000) + "!" + "(".repeat(5000);
  const aoa: unknown[][] = [["Shop", "Invoice", "Amount", "Due date"]];
  for (let i = 0; i < 200; i++) aoa.push([nasty, `INV-${i}`, 100, "2026-12-05"]);
  const bytes = workbookBytes(aoa);
  const t0 = Date.now();
  const out = workbookToAoa(XLSX, bytes);
  assert.equal(out.length, 201);
  assert.ok(Date.now() - t0 < 10_000, "parse must be fast");
});
