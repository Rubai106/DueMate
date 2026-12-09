// Production secrets fail-closed (v0.11.2, review P1 item 1d):
// in production the server refuses to boot when RETAILER_LINK_SECRET
// or RECEIPT_HMAC_SECRET is missing; in non-production the check is
// a no-op so local dev and the test suite keep working with unset
// secrets. The check is a pure function over an env record
// (lib/startup-secrets.ts), tested directly here — no server boot,
// no database. A second group of tests reads render.yaml and
// .env.example and asserts both secrets are declared there.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertProductionSecrets,
  missingProductionSecrets,
} from "../lib/startup-secrets.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("secrets_boot");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("1d: production boot without either secret → throws naming both", () => {
  const env = { NODE_ENV: "production" } as NodeJS.ProcessEnv;
  assert.deepEqual(missingProductionSecrets(env), [
    "RETAILER_LINK_SECRET",
    "RECEIPT_HMAC_SECRET",
  ]);
  assert.throws(
    () => assertProductionSecrets(env),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /RETAILER_LINK_SECRET/);
      assert.match(err.message, /RECEIPT_HMAC_SECRET/);
      assert.match(err.message, /refusing to boot in production/);
      return true;
    }
  );
});

test("1d: production boot with only one secret → throws naming just the missing one", () => {
  const onlyRetailer = {
    NODE_ENV: "production",
    RETAILER_LINK_SECRET: "x",
  } as NodeJS.ProcessEnv;
  assert.deepEqual(missingProductionSecrets(onlyRetailer), ["RECEIPT_HMAC_SECRET"]);
  assert.throws(() => assertProductionSecrets(onlyRetailer), /RECEIPT_HMAC_SECRET/);

  const onlyReceipt = {
    NODE_ENV: "production",
    RECEIPT_HMAC_SECRET: "x",
  } as NodeJS.ProcessEnv;
  assert.deepEqual(missingProductionSecrets(onlyReceipt), ["RETAILER_LINK_SECRET"]);
  assert.throws(() => assertProductionSecrets(onlyReceipt), /RETAILER_LINK_SECRET/);
});

test("1d: production boot with both secrets → no throw", () => {
  const env = {
    NODE_ENV: "production",
    RETAILER_LINK_SECRET: "x",
    RECEIPT_HMAC_SECRET: "y",
  } as NodeJS.ProcessEnv;
  assert.deepEqual(missingProductionSecrets(env), []);
  assert.doesNotThrow(() => assertProductionSecrets(env));
});

test("1d: empty or whitespace-only secrets count as missing in production", () => {
  const env = {
    NODE_ENV: "production",
    RETAILER_LINK_SECRET: "",
    RECEIPT_HMAC_SECRET: "   ",
  } as NodeJS.ProcessEnv;
  assert.deepEqual(missingProductionSecrets(env), [
    "RETAILER_LINK_SECRET",
    "RECEIPT_HMAC_SECRET",
  ]);
  assert.throws(() => assertProductionSecrets(env), /refusing to boot/);
});

test("1d: non-production never fails closed, even with no secrets set", () => {
  for (const nodeEnv of ["test", "development", undefined]) {
    const env = { NODE_ENV: nodeEnv } as NodeJS.ProcessEnv;
    assert.deepEqual(missingProductionSecrets(env), [], `NODE_ENV=${nodeEnv} must not fail closed`);
    assert.doesNotThrow(() => assertProductionSecrets(env));
  }
});

test("1d: the check reads process.env by default (production, secrets unset)", () => {
  const savedNodeEnv = process.env.NODE_ENV;
  const savedRetailer = process.env.RETAILER_LINK_SECRET;
  const savedReceipt = process.env.RECEIPT_HMAC_SECRET;
  try {
    process.env.NODE_ENV = "production";
    delete process.env.RETAILER_LINK_SECRET;
    delete process.env.RECEIPT_HMAC_SECRET;
    assert.deepEqual(missingProductionSecrets(), [
      "RETAILER_LINK_SECRET",
      "RECEIPT_HMAC_SECRET",
    ]);
    assert.throws(() => assertProductionSecrets(), /refusing to boot in production/);
  } finally {
    if (savedNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = savedNodeEnv;
    if (savedRetailer === undefined) delete process.env.RETAILER_LINK_SECRET;
    else process.env.RETAILER_LINK_SECRET = savedRetailer;
    if (savedReceipt === undefined) delete process.env.RECEIPT_HMAC_SECRET;
    else process.env.RECEIPT_HMAC_SECRET = savedReceipt;
  }
});

test("1d: render.yaml declares both secrets (sync: false, same style)", () => {
  // Normalise CRLF: a Windows checkout of render.yaml has \r\n line
  // endings, so a literal \n in the regex never matches (v0.11.9).
  // .gitattributes pins render.yaml to LF so this cannot recur on a
  // fresh checkout, but the test stays tolerant either way.
  const yaml = readFileSync(path.join(root, "render.yaml"), "utf8").replace(/\r\n/g, "\n");
  assert.match(yaml, /- key: RETAILER_LINK_SECRET\n\s+sync: false/);
  assert.match(yaml, /- key: RECEIPT_HMAC_SECRET\n\s+sync: false/);
});

test("1d: .env.example declares both secrets with empty values", () => {
  const example = readFileSync(path.join(root, ".env.example"), "utf8").replace(/\r\n/g, "\n");
  assert.match(example, /^RETAILER_LINK_SECRET=$/m);
  assert.match(example, /^RECEIPT_HMAC_SECRET=$/m);
});
