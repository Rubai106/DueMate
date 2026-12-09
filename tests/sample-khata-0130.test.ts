// J-P0-06 (Batch 2, v0.13.0): "Use the sample khata" fetches
// /sample-khata.png with no res.ok check — and the file does not
// exist in public/ (only three.min.js). A sample-khata.png DOES exist
// in a Nov 29 review copy (~/workspace/duemate-app-review/
// duemate-app/public/) — but it is a clean computer-typeset table,
// not a photograph of a real ledger, its provenance is unclear (not
// owner-supplied), and copying it in would present a mock as a real
// khata — fabricated evidence. So it was NOT used, and the button is
// REMOVED, not repaired. The photograph/upload path stays. If the
// owner supplies a real sample image later, the button may return
// WITH the res.ok guard and a plain-language error — and this file
// must be updated deliberately at the same time.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("sample_khata_0130");

const panel = readFileSync(path.join(process.cwd(), "app", "ImportPanel.tsx"), "utf8");

test("the sample-khata button is gone — no fetch of a missing asset", () => {
  assert.doesNotMatch(panel, /sample-khata/i, "no reference to the missing sample asset remains");
  assert.doesNotMatch(panel, /Use the sample khata/, "the button is gone");
  assert.doesNotMatch(panel, /useSample/, "the dead handler is gone");
});

test("the real import paths are untouched", () => {
  assert.match(panel, /Photograph the khata or upload a CSV \/ spreadsheet/, "the upload entry stays");
  assert.match(panel, /handleFile/, "file handling stays");
  assert.match(panel, /runOcr/, "photo OCR stays");
});

test("no sample khata asset exists in public/", () => {
  assert.equal(
    existsSync(path.join(process.cwd(), "public", "sample-khata.png")),
    false,
    "the asset is absent — the button cannot return without one"
  );
});
