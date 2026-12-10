import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("media_stream");

// The DB path is read when lib/db.ts is first imported, so the temp DB
// must be chosen BEFORE any app module is loaded — hence dynamic imports
// throughout this file. Nothing here touches the shipped database.
const dir = mkdtempSync(path.join(tmpdir(), "duemate-media-test-"));
process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_PHONE_NUMBER;
delete process.env.MEDIA_STREAM_URL;

const audio = await import("../server/media-audio.mjs");
const twilio = await import("../lib/twilio.ts");
const phone = await import("../lib/phone.ts");

after(() => teardownTestSchema(schema, db));

// Seed: one callable shop, one do-not-call shop, one settled invoice.
const shopOk = await db.createShop("Media Test Shop", "01710000011", 50000);
const invOk = await db.createInvoice(shopOk, "INV-M1", 10000, "2026-12-20");
await db.setPermission(shopOk, true, { capturedBy: "retailer", channel: "retailer-phone" }); // default-deny (Phase 2 item 2d): the callable fixture grants explicitly — retailer channel, since v0.19.0 strict consent
const shopBlocked = await db.createShop("Media Blocked Shop", "01710000012", 50000);
const invBlocked = await db.createInvoice(shopBlocked, "INV-M2", 5000, "2026-12-20");
await db.setPermission(shopBlocked, false);
const shopSettled = await db.createShop("Media Settled Shop", "01710000013", 50000);
const invSettled = await db.createInvoice(shopSettled, "INV-M3", 5000, "2026-12-20");
await db.settleInvoice(invSettled);

// --- mu-law ---------------------------------------------------------------

test("mu-law silence encodes to 0xFF and decodes to 0", () => {
  assert.equal(audio.mulawEncodeSample(0), 0xff);
  assert.equal(audio.mulawDecodeByte(0xff), 0);
  assert.equal(audio.mulawDecodeByte(0x7f), 0); // negative zero
  assert.deepEqual([...audio.mulawDecode(Buffer.from([0xff, 0x7f]))], [0, 0]);
});

test("mu-law encode/decode round-trips within G.711 quantisation", () => {
  // A sine sweep across the full range: G.711 is lossy (4-bit mantissa),
  // so the round-trip is approximate — bounded relative error, exact
  // sign, and exact silence. Anything worse means the tables are wrong.
  const samples = new Int16Array(2000);
  for (let i = 0; i < samples.length; i++) {
    samples[i] = Math.trunc(30000 * Math.sin((2 * Math.PI * i) / 97));
  }
  const decoded = audio.mulawDecode(audio.mulawEncode(samples));
  assert.equal(decoded.length, samples.length);
  let worstRel = 0;
  for (let i = 0; i < samples.length; i++) {
    const orig = samples[i];
    const back = decoded[i];
    if (orig === 0) {
      assert.ok(Math.abs(back) <= 8, `silence stays silent (got ${back})`);
      continue;
    }
    assert.equal(Math.sign(back), Math.sign(orig), `sign preserved at ${i}`);
    worstRel = Math.max(worstRel, Math.abs(back - orig) / Math.abs(orig));
  }
  assert.ok(worstRel < 0.06, `worst relative error ${worstRel} < 6%`);
});

test("mu-law encode clips at the G.711 maximum", () => {
  const max = audio.mulawDecodeByte(audio.mulawEncodeSample(32767));
  assert.ok(max > 31000 && max <= 32767, `clipped max decodes to ${max}`);
  assert.equal(audio.mulawEncodeSample(-32767), audio.mulawEncodeSample(32767) ^ 0x80);
});

// --- resampler + WAV ------------------------------------------------------

test("8 kHz -> 16 kHz resampler doubles length and interpolates", () => {
  const in8 = Int16Array.from([0, 1000, 2000, 1000, 0]);
  const out16 = audio.resample8kTo16k(in8);
  assert.equal(out16.length, 10);
  assert.deepEqual([...out16], [0, 500, 1000, 1500, 2000, 1500, 1000, 500, 0, 0]);
  const flat = audio.resample8kTo16k(Int16Array.from([700, 700, 700]));
  assert.deepEqual([...flat], [700, 700, 700, 700, 700, 700]);
  const empty = audio.resample8kTo16k(new Int16Array(0));
  assert.equal(empty.length, 0);
});

test("WAV wrapper is a valid 44-byte PCM header for 16 kHz mono", () => {
  const wav = audio.pcm16ToWav(Int16Array.from([0, 1000, -1000]), 16000);
  assert.equal(wav.length, 44 + 6);
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.toString("ascii", 8, 12), "WAVE");
  assert.equal(wav.toString("ascii", 12, 16), "fmt ");
  assert.equal(wav.readUInt16LE(20), 1); // PCM
  assert.equal(wav.readUInt16LE(22), 1); // mono
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(wav.readUInt16LE(34), 16); // bits per sample
  assert.equal(wav.toString("ascii", 36, 40), "data");
  assert.equal(wav.readUInt32LE(40), 6);
  assert.equal(wav.readInt16LE(44), 0);
  assert.equal(wav.readInt16LE(46), 1000);
  assert.equal(wav.readInt16LE(48), -1000);
});

// --- silence detection + framing ------------------------------------------

test("frame energy separates silence from speech", () => {
  const silence = new Int16Array(160); // all zeros
  assert.equal(audio.frameMeanAbs(silence), 0);
  assert.equal(audio.isSilentFrame(silence), true);
  const tone = new Int16Array(160);
  for (let i = 0; i < 160; i++) tone[i] = Math.trunc(8000 * Math.sin((2 * Math.PI * i) / 20));
  assert.ok(audio.frameMeanAbs(tone) > audio.SILENCE_THRESHOLD);
  assert.equal(audio.isSilentFrame(tone), false);
  // Line hiss just under the threshold still counts as silence.
  const hiss = Int16Array.from({ length: 160 }, () => 100);
  assert.equal(audio.isSilentFrame(hiss), true);
});

test("mu-law bytes chunk into 160-byte (20 ms) frames, tail dropped", () => {
  const bytes = Buffer.alloc(360, 0xff);
  const frames = audio.chunkMulawFrames(bytes);
  assert.equal(frames.length, 2);
  assert.equal(frames[0].length, 160);
  assert.equal(frames[1].length, 160);
  assert.equal(audio.chunkMulawFrames(Buffer.alloc(159)).length, 0);
});

test("stub tone generates real (non-silent) mu-law audio", () => {
  const tone = audio.generateToneMulaw(440, 0.6);
  assert.equal(tone.length, 4800); // 0.6 s x 8000 samples/s
  const decoded = audio.mulawDecode(tone);
  assert.ok(audio.frameMeanAbs(decoded) > audio.SILENCE_THRESHOLD);
});

test("ffmpeg transcodes an MP3 to 8 kHz mono mu-law", (t) => {
  // The bridge's spoken-reply path, end to end except gTTS: generate a
  // 1 s MP3 with ffmpeg itself, then transcode it back. Skipped (not
  // failed) on a host without ffmpeg — DEPLOY.md says the bridge needs
  // it for spoken replies.
  if (!audio.ffmpegAvailable()) {
    t.skip("ffmpeg not installed on this host");
    return;
  }
  const mp3 = path.join(dir, "tone.mp3");
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-y", mp3]);
  const mulaw = audio.transcodeMp3ToMulaw(mp3);
  return mulaw.then((bytes) => {
    // MP3 encoding pads the file with encoder delay + a partial final
    // frame, so 1 s in comes back as ~1.8 s out — the bound below allows
    // that padding while still catching a silent or truncated transcode.
    assert.ok(bytes.length >= 7000 && bytes.length <= 17000, `1 s of 8 kHz mu-law is ~8000 bytes plus MP3 padding (got ${bytes.length})`);
    const decoded = audio.mulawDecode(bytes.subarray(0, 8000));
    assert.ok(audio.frameMeanAbs(decoded) > audio.SILENCE_THRESHOLD, "transcoded tone is audible, not silence");
  });
});

// --- TwiML + outbound branch ----------------------------------------------

test("media TwiML is a <Stream> to the bridge URL, XML-escaped", () => {
  const xml = twilio.buildMediaTwiml("wss://example.com:8080/media?token=a&b=c");
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?><Response>'));
  assert.match(xml, /<Stream url="wss:\/\/example\.com:8080\/media\?token=a&amp;b=c"><\/Stream>/);
  assert.ok(!xml.includes("?token=a&b"));
});

test("media TwiML with a stream token passes it as a <Parameter>", () => {
  const xml = twilio.buildMediaTwiml("wss://example.com:8080/media", "tok-abc-123");
  assert.ok(
    xml.includes('<Stream url="wss://example.com:8080/media"><Parameter name="streamToken" value="tok-abc-123"/></Stream>'),
    "token rides as a Stream custom parameter"
  );
  const noToken = twilio.buildMediaTwiml("wss://example.com:8080/media", null);
  assert.doesNotMatch(noToken, /streamToken/, "no token means no parameter");
});

test("mediaStreamUrl reads MEDIA_STREAM_URL, null when unset", () => {
  assert.equal(twilio.mediaStreamUrl(), null);
  process.env.MEDIA_STREAM_URL = "wss://example.com:8080/media";
  assert.equal(twilio.mediaStreamUrl(), "wss://example.com:8080/media");
  delete process.env.MEDIA_STREAM_URL;
  assert.equal(twilio.mediaStreamUrl(), null);
});

function stubTwilioFetch(sid = "CA-media-1") {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url, init) => {
    calls.push({ url: String(url), body: init.body.toString() });
    return new Response(JSON.stringify({ sid, status: "queued" }), {
      status: 201,
      headers: { "Content-Type": "application/json" },
    });
  });
  return { calls, restore: () => { globalThis.fetch = realFetch; } };
}

function blockFetch() {
  const realFetch = globalThis.fetch;
  let n = 0;
  globalThis.fetch = (async () => {
    n++;
    throw new Error("fetch must not be called here");
  });
  return { count: () => n, restore: () => { globalThis.fetch = realFetch; } };
}

const req = () => new Request("http://localhost:3000/api/call/outbound", withCsrf( { method: "POST" }));

test("media-stream mode refuses a do-not-call shop (403) before any fetch", async () => {
  const f = blockFetch();
  try {
    const result = await phone.requestPhoneCall(invBlocked, req(), "media-stream");
    assert.equal(result.status, 403);
    assert.equal(f.count(), 0);
  } finally {
    f.restore();
  }
});

test("media-stream mode refuses a settled invoice (409) and outside call hours (409)", async () => {
  const f = blockFetch();
  try {
    const settled = await phone.requestPhoneCall(invSettled, req(), "media-stream");
    assert.equal(settled.status, 409);
    process.env.CALL_HOURS_START = "00:00";
    process.env.CALL_HOURS_END = "00:00"; // empty window: never inside hours
    const hours = await phone.requestPhoneCall(invOk, req(), "media-stream");
    assert.equal(hours.status, 409);
    assert.match(String(hours.body.error), /Outside call hours/);
    assert.equal(f.count(), 0);
  } finally {
    process.env.CALL_HOURS_START = "00:00";
    process.env.CALL_HOURS_END = "23:59";
    f.restore();
  }
});

test("media-stream mode: Twilio gate still fires first when both are missing", async () => {
  process.env.MEDIA_STREAM_URL = "wss://example.com:8080/media";
  const f = blockFetch();
  try {
    const result = await phone.requestPhoneCall(invOk, req(), "media-stream");
    assert.equal(result.status, 503);
    assert.match(String(result.body.error), /Phone calls are not configured/);
    assert.equal(f.count(), 0);
  } finally {
    delete process.env.MEDIA_STREAM_URL;
    f.restore();
  }
});

test("media-stream mode: Twilio configured but no bridge URL is a clean 503", async () => {
  process.env.TWILIO_ACCOUNT_SID = "AC-test";
  process.env.TWILIO_AUTH_TOKEN = "tok-test";
  process.env.TWILIO_PHONE_NUMBER = "+15551234567";
  const f = blockFetch();
  try {
    const result = await phone.requestPhoneCall(invOk, req(), "media-stream");
    assert.equal(result.status, 503);
    assert.match(String(result.body.error), /Live media streaming is not configured/);
    assert.equal(f.count(), 0);
  } finally {
    f.restore();
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_PHONE_NUMBER;
  }
});

test("media-stream mode places the call with the media-twiml URL", async () => {
  process.env.TWILIO_ACCOUNT_SID = "AC-test";
  process.env.TWILIO_AUTH_TOKEN = "tok-test";
  process.env.TWILIO_PHONE_NUMBER = "+15551234567";
  process.env.MEDIA_STREAM_URL = "wss://example.com:8080/media";
  const { calls, restore } = stubTwilioFetch("CA-media-2");
  try {
    const result = await phone.requestPhoneCall(invOk, req(), "media-stream");
    assert.equal(result.status, 200);
    assert.equal(result.body.sid, "CA-media-2");
    assert.equal(result.body.mode, "media-stream");
    assert.equal(calls.length, 1);
    const urlParam = decodeURIComponent(calls[0].body);
    assert.match(urlParam, /\/api\/call\/media-twiml\?invoiceId=/);
    assert.doesNotMatch(urlParam, /\/api\/call\/twiml\?/);
    assert.equal((await db.getCallBySid("CA-media-2"))?.invoice_id, invOk);
  } finally {
    restore();
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_PHONE_NUMBER;
    delete process.env.MEDIA_STREAM_URL;
  }
});

test("Gather mode is unchanged when the bridge is configured", async () => {
  process.env.TWILIO_ACCOUNT_SID = "AC-test";
  process.env.TWILIO_AUTH_TOKEN = "tok-test";
  process.env.TWILIO_PHONE_NUMBER = "+15551234567";
  process.env.MEDIA_STREAM_URL = "wss://example.com:8080/media";
  const { calls, restore } = stubTwilioFetch("CA-media-3");
  // Batch 2, v0.13.0 (audit J-P1-03/J-P1-08): this test places TWO
  // calls, and a manual call holds a per-invoice lease and consumes
  // the shop's one-call day — so it needs two fresh shops instead of
  // reusing invOk (already called by the media-stream test above).
  const gatherShop = await db.createShop("Gather Test Shop", "01710000021", 50000);
  const gatherInv = await db.createInvoice(gatherShop, "INV-G1", 10000, "2026-12-20");
  await db.setPermission(gatherShop, true, { capturedBy: "retailer", channel: "retailer-phone" }); // retailer channel: v0.19.0 strict consent
  const bogusShop = await db.createShop("Bogus Mode Shop", "01710000022", 50000);
  const bogusInv = await db.createInvoice(bogusShop, "INV-G2", 10000, "2026-12-20");
  await db.setPermission(bogusShop, true, { capturedBy: "retailer", channel: "retailer-phone" }); // retailer channel: v0.19.0 strict consent
  try {
    const result = await phone.requestPhoneCall(gatherInv, req());
    assert.equal(result.status, 200);
    assert.equal(result.body.mode, undefined);
    const urlParam = decodeURIComponent(calls[0].body);
    assert.match(urlParam, /\/api\/call\/twiml\?invoiceId=/);
    assert.doesNotMatch(urlParam, /media-twiml/);
    // An unknown mode string is also the Gather loop, not an error.
    const weird = await phone.requestPhoneCall(bogusInv, req(), "bogus-mode");
    assert.equal(weird.status, 200);
    assert.equal(weird.body.mode, undefined);
  } finally {
    restore();
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_PHONE_NUMBER;
    delete process.env.MEDIA_STREAM_URL;
  }
});
