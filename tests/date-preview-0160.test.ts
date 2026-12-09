// J-P2-09 — date-input inline preview: a typed yyyy-mm-dd date
// previews as "Saturday, 12 December 2026" inline; a bad date shows
// a message instead of failing silently on submit.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { previewDate } from "../lib/dates.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("date_preview_0160");

const readSrc = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8").replace(/\r\n/g, "\n");

test("previewDate shows the long form for a real date", () => {
  // Correction to the audit's example: 2026-12-12 is a Saturday,
  // not a Friday — verified with `date -d`.
  assert.equal(previewDate("2026-12-12"), "Saturday, 12 December 2026");
  assert.equal(previewDate("2024-02-29"), "Thursday, 29 February 2024");
  assert.equal(previewDate("2026-12-20"), "Sunday, 20 December 2026");
});

test("previewDate refuses impossible and malformed dates", () => {
  assert.equal(previewDate("2026-02-31"), null, "31 February is not a date");
  assert.equal(previewDate("2026-13-01"), null, "month 13 is not a date");
  assert.equal(previewDate("12/12/2026"), null, "dd/mm/yyyy is not the format");
  assert.equal(previewDate("tomorrow"), null, "words are not a date");
  assert.equal(previewDate(""), null, "empty shows no line, not an error");
  assert.equal(previewDate("   "), null, "blank shows no line, not an error");
});

test("the three date fields use the shared DateInput, not bare text inputs", () => {
  for (const [file, labels] of [
    ["app/PromisePanel.tsx", ["Promise date", "Delivery date", "Agreed delivery date"]],
    ["app/ImportPanel.tsx", ["Due date"]],
  ] as const) {
    const src = readSrc(file);
    for (const label of labels) {
      assert.match(src, new RegExp(`<DateInput[\\s\\S]*?ariaLabel="${label}"`), `${file} renders ${label} through DateInput`);
    }
    assert.doesNotMatch(src, /pattern="\\d\{4\}-\\d\{2\}-\\d\{2\}"/, `${file} carries no bare yyyy-mm-dd pattern — it lives in DateInput`);
  }
  const add = readSrc("app/AddForms.tsx");
  assert.match(add, /<DateInput name="dueDate" required/, "the add-invoice due date is a DateInput with its name kept");
  assert.match(add, /setDueDate\(""\)/, "a successful add clears the controlled due date");
});

test("DateInput previews through previewDate and flags a bad date", () => {
  const src = readSrc("app/DateInput.tsx");
  assert.match(src, /previewDate\(value\)/, "the preview comes from the shared helper");
  assert.match(src, /Not a real date — use yyyy-mm-dd\./, "a bad date shows a message");
  assert.match(src, /value\.trim\(\) !== ""/, "an empty field shows no line");
  assert.match(src, /pattern="\\d\{4\}-\\d\{2\}-\\d\{2\}"/, "the pattern lives in DateInput");
});
