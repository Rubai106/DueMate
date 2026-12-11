// v0.17.0, final transformation, audit F-04 — OCR hardening:
// the khata upload is capped at 10 MB (before the body is buffered),
// the temp file carries a crypto-random name (no more Date.now()
// collisions mixing two distributors' khatas), Tesseract runs under
// a 60 s kill timeout, and the temp file is removed in a finally.
//
// The hardening tests run a fake `tesseract` from a temp bin dir on
// PATH: an echo script that answers with TSV built from the input
// file's own bytes (so a mixed-up upload is visible as the wrong
// marker in the response), and a sleep script for the hang test.
// The fake is used even where a real binary exists, so those tests
// control the OCR output exactly; the D9 test below is the one that
// uses the real binary, and only when one is present.
//
// v0.19.0, D9 — OCR completion: the Dockerfile already provisions
// tesseract-ocr + tesseract-ocr-ben (checked, not added — see the
// Dockerfile pins below), and the suite now also proves the REAL
// path: when a real `tesseract` binary is on PATH, a generated
// khata photo (tests/fixtures/khata-sample.png — "Rahim Store /
// INV-9001 / 2026-12-20 / Tk 5000 / রহিম স্টোর", rendered with PIL
// + DejaVu Sans / Noto Sans Bengali) goes through the route and
// comes back as drafts. Where there is no real binary (CI, a fresh
// sandbox) that test skips instead of faking a pass.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { register } from "node:module";
import { mkdtempSync, readFileSync, writeFileSync, chmodSync, readdirSync, existsSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("ocr_hardening_0170");

const dir = mkdtempSync(path.join(tmpdir(), "duemate-ocr-0170-test-"));
process.env.RECEIPT_HMAC_SECRET = "test-only-receipt-hmac-secret-for-ocr-tests-0170";
process.env.RETAILER_LINK_SECRET = "test-only-retailer-link-secret-for-ocr-tests-0170";

const auth = await import("../lib/auth.ts");
const ocr = await import("../lib/ocr.ts");
const ocrRoute = await import("../app/api/import/ocr/route.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");

// --- staff session (same shape as tests/security.test.ts) -------------------
const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
}

async function bossSession(): Promise<string> {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "boss", password: "bosspass1" }),
    }))
  );
  assert.equal(res.status, 200, "fixture login as boss must succeed");
  const cookie = cookieOf(res);
  assert.ok(cookie, "fixture login must set a session cookie");
  return cookie;
}

const boss = await bossSession();

// --- fake tesseract ---------------------------------------------------------
const binDir = mkdtempSync(path.join(tmpdir(), "duemate-fake-tesseract-0170-"));
const realPath = process.env.PATH ?? "";
const logPath = path.join(dir, "tesseract-invocations.log");
const echoScript = `#!/bin/sh
echo "$1" >> "${logPath}"
content=$(cat "$1")
printf 'level\\tpage_num\\tblock_num\\tpar_num\\tline_num\\tword_num\\tleft\\ttop\\twidth\\theight\\tconf\\ttext\\n'
printf '5\\t1\\t1\\t1\\t1\\t1\\t0\\t0\\t100\\t20\\t95\\tINV-9001 2026-12-20 ৳5000 %s\\n' "$content"
`;
const sleepScript = `#!/bin/sh
sleep 30
`;
function installFakeTesseract(script: string): void {
  const adapter=path.join(binDir,"fake-ocr.cjs");
  writeFileSync(adapter,script===sleepScript?"setTimeout(()=>{},30000)":`
    const fs=require('fs');const file=process.argv[2];fs.appendFileSync(${JSON.stringify(logPath)},file+'\\n');
    console.log('level\\tpage_num\\tblock_num\\tpar_num\\tline_num\\tword_num\\tleft\\ttop\\twidth\\theight\\tconf\\ttext');
    console.log('5\\t1\\t1\\t1\\t1\\t1\\t0\\t0\\t100\\t20\\t95\\tINV-9001 2026-12-20 ৳5000 '+fs.readFileSync(file,'utf8'));
  `);
  process.env.DUEMATE_OCR_TEST_ADAPTER=adapter;
}
function removeFakeTesseract(): void {
  delete process.env.DUEMATE_OCR_TEST_ADAPTER;
  process.env.PATH = realPath;
}

after(async () => {
  process.env.PATH = realPath;
  await teardownTestSchema(schema, db);
});

// v0.11.13: normalise CRLF.
const readSrc = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const repo = (p: string) => readSrc(path.join(process.cwd(), p));

function reqWithCookie(url: string, cookie: string | null, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers ?? {});
  if (cookie) headers.set("cookie", cookie);
  return new Request(url, withCsrf( { ...init, headers }));
}

function khataLeftovers(): string[] {
  return readdirSync(tmpdir()).filter((f) => f.startsWith("khata-"));
}

async function postPhoto(marker: string): Promise<Response> {
  const form = new FormData();
  form.append("photo", new File([marker], "khata.png", { type: "image/png" }));
  return ocrRoute.POST(reqWithCookie("http://localhost/api/import/ocr", boss, { method: "POST", body: form }));
}

test("F-04: an oversized upload answers 413 and Tesseract never runs", async () => {
  installFakeTesseract(echoScript);
  try {
    const big = new File(["x".repeat(10 * 1024 * 1024 + 1)], "khata.png", { type: "image/png" });
    const form = new FormData();
    form.append("photo", big);
    const res = await ocrRoute.POST(
      reqWithCookie("http://localhost/api/import/ocr", boss, { method: "POST", body: form })
    );
    assert.equal(res.status, 413, "a >10 MB khata must be refused");
    assert.equal(((await res.json()) as { error: string }).error, "request body too large");
    assert.equal(existsSync(logPath), false, "an oversized upload must never reach Tesseract");
  } finally {
    removeFakeTesseract();
  }
});

test("F-04: a lying Content-Length is refused before the body is read", async () => {
  installFakeTesseract(echoScript);
  try {
    const form = new FormData();
    form.append("photo", new File(["tiny"], "khata.png", { type: "image/png" }));
    const req = reqWithCookie("http://localhost/api/import/ocr", boss, { method: "POST", body: form });
    req.headers.set("content-length", String(11 * 1024 * 1024));
    const res = await ocrRoute.POST(req);
    assert.equal(res.status, 413, "the declared size is checked before formData buffers anything");
    assert.equal(existsSync(logPath), false, "the refused upload must never reach Tesseract");
  } finally {
    removeFakeTesseract();
  }
});

test("F-04: two simultaneous uploads never mix — each gets its own OCR", async () => {
  installFakeTesseract(echoScript);
  try {
    const before = khataLeftovers();
    const [resA, resB] = await Promise.all([postPhoto("MARKER-AAA"), postPhoto("MARKER-BBB")]);
    assert.equal(resA.status, 200);
    assert.equal(resB.status, 200);
    const rowsA = ((await resA.json()) as { rows: { raw: string }[] }).rows;
    const rowsB = ((await resB.json()) as { rows: { raw: string }[] }).rows;
    assert.ok(rowsA.length > 0 && rowsB.length > 0, "both uploads must produce drafts");
    assert.ok(rowsA.every((r) => r.raw.includes("MARKER-AAA")), "A's drafts must carry A's khata only");
    assert.ok(rowsB.every((r) => r.raw.includes("MARKER-BBB")), "B's drafts must carry B's khata only");
    assert.ok(!rowsA.some((r) => r.raw.includes("MARKER-BBB")), "A must not contain B's khata");
    assert.ok(!rowsB.some((r) => r.raw.includes("MARKER-AAA")), "B must not contain A's khata");
    assert.deepEqual(khataLeftovers(), before, "no temp khata file may be left behind");
  } finally {
    removeFakeTesseract();
  }
});

test("F-04: a hanging Tesseract is killed by the timeout (helper level)", async () => {
  installFakeTesseract(sleepScript);
  try {
    const png = path.join(dir, "hang.png");
    writeFileSync(png, "not-a-real-png");
    const t0 = Date.now();
    const out = await ocr.runTesseract(png, { timeoutMs: 200 });
    const elapsed = Date.now() - t0;
    assert.equal(out, null, "a timed-out Tesseract answers null, like any OCR failure");
    assert.ok(elapsed < 5000, `the timeout must fire in ~200 ms, not hang — took ${elapsed} ms`);
    assert.equal(ocr.OCR_TIMEOUT_MS, 60_000, "the production timeout is 60 s");
  } finally {
    removeFakeTesseract();
  }
});

test("F-04: no Tesseract at all answers 502 and leaves no temp file", async () => {
  removeFakeTesseract(); // with no fake on PATH the route falls back to
  // whatever real binary exists — and the marker below is not a valid
  // image, so even a real Tesseract fails on it and the route answers 502
  const before = khataLeftovers();
  const res = await postPhoto("MARKER-CCC");
  assert.equal(res.status, 502);
  assert.equal(((await res.json()) as { error: string }).error, "OCR failed on this image");
  assert.deepEqual(khataLeftovers(), before, "a failed OCR must still clean up its temp file");
});

test("F-04: a successful OCR leaves no temp file (finally cleanup)", async () => {
  installFakeTesseract(echoScript);
  try {
    const before = khataLeftovers();
    const res = await postPhoto("MARKER-DDD");
    assert.equal(res.status, 200);
    const rows = ((await res.json()) as { rows: { raw: string; amount: number; number: string }[] }).rows;
    assert.ok(rows.length > 0 && rows[0].raw.includes("MARKER-DDD"));
    assert.equal(rows[0].number, "INV-9001");
    assert.equal(rows[0].amount, 5000);
    assert.deepEqual(khataLeftovers(), before, "a successful OCR must still clean up its temp file");
  } finally {
    removeFakeTesseract();
  }
});

test("F-04: source pins — crypto-random temp name, helper, finally", () => {
  const route = repo("app/api/import/ocr/route.ts");
  assert.match(route, /const tmp = path\.join\(tmpdir\(\), `khata-\$\{randomBytes\(16\)/, "the temp name is crypto-random");
  assert.doesNotMatch(route, /khata-\$\{Date\.now\(\)\}/, "no more Date.now() temp names");
  assert.match(route, /runTesseract\(tmp\)/, "the route runs OCR through the helper");
  assert.match(route, /finally\s*\{[^}]*unlink\(tmp\)/, "the temp file is removed in a finally");
  assert.match(route, /OCR_MAX_IMAGE_BYTES/, "the size cap is enforced in the route");
  assert.match(repo("lib/ocr.ts"), /timeout: opts\?\.timeoutMs \?\? OCR_TIMEOUT_MS/, "the helper carries the timeout");
  assert.match(repo("lib/ocr.ts"), /killSignal: "SIGKILL"/, "a hung Tesseract is killed outright");
  assert.match(repo("lib/ocr.ts"), /"ben\+eng"/, "the helper asks Tesseract for Bangla + English");
});

test("D9: source pins — the production image provisions Tesseract, and Render builds from it", () => {
  const dockerfile = repo("Dockerfile");
  assert.match(dockerfile, /tesseract-ocr\b/, "the Dockerfile installs Tesseract");
  assert.match(dockerfile, /tesseract-ocr-ben/, "the Dockerfile installs the Bangla language data");
  const render = repo("render.yaml");
  assert.match(render, /env: docker/, "Render builds the service as a Docker image");
  assert.match(render, /dockerfilePath: \.\/Dockerfile/, "Render builds from this Dockerfile, so production has Tesseract");
});

// --- real Tesseract (D9) ----------------------------------------------------
// Runs only when a real `tesseract` binary is on PATH; otherwise the
// test skips instead of faking a pass. In this sandbox Tesseract was
// installed with: apt-get install -y tesseract-ocr tesseract-ocr-ben
// (tesseract 5.3.4). On Rubai's Windows machine the equivalent step
// is installing Tesseract (e.g. via the UB Mannheim installer) with
// the Bengali data, then running this file.
const hasRealTesseract = (() => {
  try {
    execFileSync("tesseract", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

(hasRealTesseract ? test : test.skip)(
  "D9: real Tesseract reads a khata photo through the route",
  async () => {
    removeFakeTesseract(); // make sure the real binary answers, not the fake
    const png = readFileSync(path.join(process.cwd(), "tests/fixtures/khata-sample.png"));
    const form = new FormData();
    form.append("photo", new File([png], "khata.png", { type: "image/png" }));
    const before = khataLeftovers();
    const res = await ocrRoute.POST(
      reqWithCookie("http://localhost/api/import/ocr", boss, { method: "POST", body: form })
    );
    assert.equal(res.status, 200, "a readable khata photo must return drafts, not a 502");
    const rows = (
      (await res.json()) as { rows: { raw: string; number: string; amount: number; confidence: number }[] }
    ).rows;
    assert.ok(
      rows.some((r) => r.number === "INV-9001"),
      `a draft must carry the invoice number — got ${JSON.stringify(rows)}`
    );
    assert.ok(
      rows.some((r) => r.amount === 5000),
      `a draft must carry the ৳5000 amount — got ${JSON.stringify(rows)}`
    );
    assert.deepEqual(khataLeftovers(), before, "a successful real OCR must still clean up its temp file");
  }
);
