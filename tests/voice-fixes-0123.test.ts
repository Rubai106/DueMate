// v0.12.3 — two defects found by the end-to-end verification
// (2026-12-03, post-v0.12.2):
// 1. TTS broken: POST /api/call/tts returned 502 because the app
//    spawned the vendored gtts-cli directly and the file is mode 644
//    on GitHub (snapshot pushes never preserve +x). Fixed by running
//    it through the Python interpreter (lib/tts-audio.ts).
// 2. ASR noise defeated the stop phrase: Whisper heard "আর ফন করেন
//    না" for "আর ফোন করবেন না" and the exact-substring stop check
//    missed it. Fixed by normalising the common Whisper confusions
//    (ফন→ফোন, করেন→করবেন, ডাকেন→ডাকবেন, দেবেন→দিবেন) before
//    matching (lib/call.ts). The phrase list itself is unchanged.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { writeFileSync,copyFileSync,mkdtempSync, rmSync, statSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("voice_fixes_0123");

// The DB path is read when lib/db.ts is first imported, so the temp DB
// must be chosen BEFORE any app module is loaded. All dynamic imports
// are at the TOP of this file (see v0.11.12, test 216).
// Call-hours window wide open for the route tests (real time in Dhaka
// may be outside 09:00–20:00 when the suite runs).
process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";

const auth = await import("../lib/auth.ts");
const call = await import("../lib/call.ts");
const ttsAudio = await import("../lib/tts-audio.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const ttsRoute = await import("../app/api/call/tts/route.ts");
const respondRoute = await import("../app/api/call/respond/route.ts");

after(() => teardownTestSchema(schema, db));

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const vendoredCli = path.join(repoRoot, "vendor", "bin", "gtts-cli");

const staffId = await db.createUser("staff1", auth.hashPassword("staffpass1"), "staff", 1);
await db.setUserPassword(staffId, auth.hashPassword("staffpass1"), new Date().toISOString());

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
}

async function staffSession(): Promise<string> {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "staff1", password: "staffpass1" }),
    }))
  );
  assert.equal(res.status, 200, "staff login must succeed");
  return cookieOf(res)!;
}

test("TTS: the route returns real audio with the vendored CLI at mode 644", async () => {
  const cookie = await staffSession();
  const text = "ধন্যবাদ, ভালো থাকবেন";
  // Force a fresh synthesis through the interpreter: drop any cached
  // file for this text so the test cannot pass on a stale MP3.
  const cached = ttsAudio.speechFilePath(ttsAudio.audioIdForText(text));
  if (cached) rmSync(cached, { force: true });
  // Prove the fix in the broken state: the vendored file is mode 644
  // on GitHub (no +x bit survives a snapshot push). Run the route
  // with the file at 644 and restore its mode afterwards.
  const dir=mkdtempSync(path.join(tmpdir(),"duemate-tts-"));
  const cli=path.join(dir,"gtts-cli");
  // The real non-executable entry point imports this controlled provider implementation through its script directory.
  copyFileSync(vendoredCli,cli);
  const pkg=path.join(dir,"gtts");
  await (await import("node:fs/promises")).mkdir(pkg,{recursive:true});
  writeFileSync(path.join(pkg,"__init__.py"),"");
  writeFileSync(path.join(pkg,"cli.py"),"import sys,shutil,os\ndef tts_cli():\n shutil.copyfile(os.environ['DUEMATE_TEST_MP3'],sys.argv[sys.argv.index('-o')+1])\n");
  process.env.DUEMATE_TEST_MP3=path.join(repoRoot,"tests","fixtures","tone.mp3");
  process.env.DUEMATE_GTTS_CLI=cli;
  chmodSync(cli,0o644);
  try {
    if(process.platform!=="win32") assert.equal(statSync(cli).mode & 0o777,0o644);
    const res = await ttsRoute.POST(
      new Request("http://localhost/api/call/tts", withCsrf( {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ text }),
      }))
    );
    assert.equal(res.status, 200, "TTS must not 502 with the CLI at mode 644");
    assert.match(res.headers.get("content-type") ?? "", /audio\/mpeg/);
    const bytes = new Uint8Array(await res.arrayBuffer());
    assert.ok(bytes.length > 100, "response must be real audio, not an empty body");
    const isMp3 = (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
    assert.ok(isMp3, "response must start with an MP3 header (ID3 or frame sync)");
  } finally {
    delete process.env.DUEMATE_GTTS_CLI;delete process.env.DUEMATE_TEST_MP3;rmSync(dir,{recursive:true,force:true});
  }
});

test("Stop phrases: the observed Whisper mis-transcription stops the call", () => {
  // Exact phrases (already covered in calls.test.ts — the anchor).
  assert.equal(call.isStopRequest("আর ফোন করবেন না, ধন্যবাদ"), true);
  assert.equal(call.isStopRequest("আর কল করবেন না"), true);
  assert.equal(call.isStopRequest("Please don't call me again"), true);
  assert.equal(call.isStopRequest("stop calling"), true);
  // The observed mis-transcription from the E2E run (Whisper heard
  // "আর ফন করেন না" for "আর ফোন করবেন না").
  assert.equal(call.isStopRequest("আর ফন করেন না"), true);
  // Neighbouring noise variants of the same class.
  assert.equal(call.isStopRequest("আর ফোন করেন না"), true);
  assert.equal(call.isStopRequest("আর ফন করবেন না"), true);
  assert.equal(call.isStopRequest("ফন করেন না"), true);
  assert.equal(call.isStopRequest("আর কল করেন না"), true);
  assert.equal(call.isStopRequest("আর ডাকেন না"), true);
  assert.equal(call.isStopRequest("ফোন দেবেন না"), true);
});

test("Stop phrases: ordinary non-stop phrases must NOT trigger a stop", () => {
  assert.equal(call.isStopRequest("হ্যাঁ, হিসাবটা ঠিক আছে"), false);
  assert.equal(call.isStopRequest("I will pay on Monday"), false);
  // A promise statement: "দেবো" (I will give) is not "দেবেন".
  assert.equal(call.isStopRequest("আমি তেরো তারিখে ৮২০০ টাকা দেবো"), false);
  // A question about what someone does — "করেন" without "না" or a
  // call verb is not a refusal.
  assert.equal(call.isStopRequest("আপনি কী করেন?"), false);
  // First-person future, no negation.
  assert.equal(call.isStopRequest("আমি ফোন করবো"), false);
  // Past tense, no negation.
  assert.equal(call.isStopRequest("ফোন করেছিলাম"), false);
});

test("Stop phrases: a mis-heard refusal parses as STOP; practice on real data mutates nothing", async () => {
  const cookie = await staffSession();
  const shopId = await db.createShop("Stop Test Shop", "01710000041", 50000, 1);
  const invoiceId = await db.createInvoice(shopId, "INV-S1", 10000, "2026-12-20");
  await db.setPermission(shopId, true, { capturedBy: "retailer", channel: "retailer-phone" }); // retailer channel: v0.19.0 strict consent — the gate must pass for the stop-request path to run
  const first = await respondRoute.POST(
    new Request("http://localhost/api/call/respond", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({
        invoiceId,
        history: [{ role: "user", content: "আর ফন করেন না" }],
      }),
    }))
  );
  assert.equal(first.status, 200, "the stop turn itself answers 200");
  const firstBody = (await first.json()) as { reply?: string; action?: { type?: string } };
  assert.equal(firstBody.action?.type, "STOP", "the mis-heard refusal must parse as STOP");
  assert.match(firstBody.reply ?? "", /বন্ধ/);
  assert.equal((await db.getPermissions()).get(shopId), true, "practice on real records must not withdraw real consent (defect: practice mutating real data)");
  const second = await respondRoute.POST(
    new Request("http://localhost/api/call/respond", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({
        invoiceId,
        history: [{ role: "user", content: "হ্যালো" }],
      }),
    }))
  );
  assert.notEqual(second.status, 500, "a further practice turn answers without mutating real records");
  assert.equal((await db.getPermissions()).get(shopId), true, "permission still untouched after further practice");
});
