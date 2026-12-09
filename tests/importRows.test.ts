import { test } from "node:test";
import assert from "node:assert/strict";
import {
  sheetRowsToDraftRows,
  parseDueDateCell,
  parseAmountCell,
  excelSerialToISO,
} from "../lib/importRows.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("importrows");

test("Sheet rows map to draft rows, header skipped", () => {
  const rows = sheetRowsToDraftRows([
    ["Shop", "Invoice", "Amount", "Due date"],
    ["Rahela Store", "INV-301", "৳12,500", "2026-12-05"],
    ["Karim Traders", "inv-302", 8200, "2026-12-10"],
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].shopName, "Rahela Store");
  assert.equal(rows[0].number, "INV-301");
  assert.equal(rows[0].amount, 12500);
  assert.equal(rows[0].dueDate, "2026-12-05");
  assert.equal(rows[0].uncertain, false);
  assert.equal(rows[1].number, "INV-302");
  assert.equal(rows[1].amount, 8200);
});

test("Sheet rows flag bad rows uncertain instead of dropping them", () => {
  const rows = sheetRowsToDraftRows([
    ["Alam Store", "INV-303", "not a number", "2026-12-05"],
    ["", "INV-304", 5000, ""],
    ["New Market Store", "INV-305", "5000 Tk", "05/12/2026"],
  ]);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].uncertain, true);
  assert.equal(rows[0].amount, 0);
  assert.equal(rows[1].uncertain, true);
  assert.equal(rows[2].uncertain, false);
  assert.equal(rows[2].amount, 5000);
  assert.equal(rows[2].dueDate, "2026-12-05");
});

test("Short and empty rows are skipped", () => {
  const rows = sheetRowsToDraftRows([
    ["Only Shop"],
    ["", "", "", ""],
    ["Rahela Store", "INV-306", 1000, "2026-12-05"],
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].number, "INV-306");
});

test("Excel serial dates convert to ISO dates", () => {
  // 45658 is 2025-01-01 as an Excel serial.
  assert.equal(excelSerialToISO(45658), "2025-01-01");
  assert.equal(parseDueDateCell(45658), "2025-01-01");
  assert.equal(parseDueDateCell("2026-12-05"), "2026-12-05");
  assert.equal(parseDueDateCell("05.12.2026"), "2026-12-05");
  assert.equal(parseDueDateCell("garbage"), "");
  assert.equal(parseDueDateCell(new Date("2026-12-05T00:00:00Z")), "2026-12-05");
});

test("Amounts strip currency marks and commas", () => {
  assert.equal(parseAmountCell("৳12,500"), 12500);
  assert.equal(parseAmountCell("5000 Tk"), 5000);
  assert.equal(parseAmountCell("5000 BDT"), 5000);
  assert.equal(parseAmountCell(8200), 8200);
  assert.equal(parseAmountCell("nope"), 0);
});
