// Local Media Streams test harness — NOT part of `npm test` (it spawns
// the bridge as a child process). Run it directly, with DATABASE_URL set
// (source ~/workspace/duemate-neon.env first — never print that file):
//
//   node tests/media-harness.mjs
//
// What it does, with no network, no Groq key, no Twilio and no ffmpeg:
//   1. Seeds a throwaway Postgres test schema (shop + invoice + call rows).
//   2. Starts the bridge on a test port with MEDIA_BRIDGE_TTS_STUB=1, so
//      spoken replies are a sine tone instead of gTTS/ffmpeg.
//   3. Opens a WS client speaking the Twilio Media Streams protocol:
//      `connected` + `start` + tone media frames + silence frames, and
//      asserts media frames come BACK from the bridge (the greeting, then
//      the closing line after transcription fails without a Groq key).
//      The harness FAILS if zero outbound media frames arrive — it must
//      not be able to pass while the bridge silently sends nothing.
//   4. Sends media on a streamSid that was never started and asserts the
//      bridge does not crash.
//   5. Opens a clean stream, waits for the greeting, sends `stop`, and
//      asserts the socket closes cleanly and the call row is marked
//      `completed`.
//   6. A stream with the WRONG token is closed at once — no greeting,
//      no conversation, the call row untouched.
//   7. A connection to a wrong path is rejected at once (v0.11.0,
//      Phase 2 item 2c: only the MEDIA_STREAM_URL path is accepted).
//   8. A stream with NO token at all is closed at once, no greeting,
//      call row untouched (the missing-token case; wrong token is 6).
//
// Exit 0 = all assertions passed. Anything else prints the failure and
// exits 1. The bridge's own stdout/stderr are shown on failure.
//
// v0.18.0: Postgres — the throwaway database is a per-run test schema
// (setupTestSchema), and the bridge child inherits DATABASE_URL +
// DUEMATE_TEST_SCHEMA from this process, so it talks to the same schema.

import { spawn } from "node:child_process";
import path from "node:path";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { fileURLToPath } from "node:url";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 18081;

process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
delete process.env.GROQ_API_KEY;
delete process.env.TWILIO_ACCOUNT_SID;

const { schema, db } = await setupTestSchema("media_harness");
const audio = await import("../server/media-audio.mjs");

const shop = await db.createShop("Harness Shop", "01710000021", 50000);
await db.setPermission(shop, true); // default-deny (Phase 2 item 2d): the harness shop grants explicitly
const inv = await db.createInvoice(shop, "INV-H1", 10000, "2026-12-20");
await db.recordCall(inv, shop, "CA-harness-1", "in-progress");
await db.recordCall(inv, shop, "CA-harness-3", "in-progress");
await db.recordCall(inv, shop, "CA-harness-4", "in-progress");
await db.recordCall(inv, shop, "CA-harness-5", "in-progress");
// The stream token is minted with the call row (v0.10.1, security fix
// 5): a real Twilio stream carries it as a custom parameter, and the
// bridge closes the socket without it. The harness reads the stored
// tokens and presents them like Twilio would.
const token1 = (await db.getCallBySid("CA-harness-1"))?.stream_token ?? "";
const token3 = (await db.getCallBySid("CA-harness-3"))?.stream_token ?? "";
assert.match(token1, /^[a-f0-9]{64}$/, "harness call 1 has a minted token");
assert.match(token3, /^[a-f0-9]{64}$/, "harness call 3 has a minted token");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`  ok: ${name}`);
  } catch (err) {
    failures.push(`${name}: ${err.message}`);
    console.log(`  FAIL: ${name}: ${err.message}`);
  }
};

let bridge;
let bridgeOut = "";
try {
  bridge = spawn("node", ["server/media-bridge.mjs"], {
    cwd: ROOT,
    env: {
      ...process.env,
      MEDIA_BRIDGE_PORT: String(PORT),
      MEDIA_BRIDGE_TTS_STUB: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  bridge.stdout.on("data", (d) => { bridgeOut += d.toString(); });
  bridge.stderr.on("data", (d) => { bridgeOut += d.toString(); });

  // Wait for the listening line (or fail fast if the bridge dies).
  const started = await Promise.race([
    new Promise((resolve) => {
      const timer = setInterval(() => {
        if (bridgeOut.includes("listening on")) { clearInterval(timer); resolve(true); }
      }, 50);
      setTimeout(() => { clearInterval(timer); resolve(false); }, 10000);
    }),
    new Promise((resolve) => bridge.on("exit", () => resolve(false))),
  ]);
  assert.ok(started, `bridge did not start listening within 10 s. Output so far:\n${bridgeOut}`);
  console.log("bridge started");

  const connect = (wsPath = "/media") =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${PORT}${wsPath}`);
      ws.on("open", () => resolve(ws));
      ws.on("error", reject);
      setTimeout(() => reject(new Error("connect timed out")), 5000);
    });

  const waitClose = (ws, ms = 10000) =>
    new Promise((resolve) => {
      if (ws.readyState === 3) return resolve(true);
      const t = setTimeout(() => resolve(false), ms);
      ws.on("close", () => { clearTimeout(t); resolve(true); });
    });

  const toneFrames = audio.chunkMulawFrames(audio.generateToneMulaw(440, 0.2));
  const silenceFrame = Buffer.alloc(160, 0xff);

  // --- Connection 1: full turn — greeting, tone + silence, ASR fails
  // (no Groq key), closing line, stream ends. -------------------------
  {
    const ws = await connect();
    let outboundMedia = 0;
    ws.on("message", (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.event === "media") outboundMedia++;
      } catch { /* ignore */ }
    });
    ws.send(JSON.stringify({ event: "connected", protocol: "Call", version: "1.0.0" }));
    ws.send(JSON.stringify({
      event: "start",
      streamSid: "MZ-harness-1",
      start: { streamSid: "MZ-harness-1", callSid: "CA-harness-1", accountSid: "AC-test", customParameters: { streamToken: token1 } },
    }));
    await sleep(300);
    for (const frame of toneFrames) {
      ws.send(JSON.stringify({ event: "media", streamSid: "MZ-harness-1", media: { payload: frame.toString("base64") } }));
    }
    for (let i = 0; i < 50; i++) {
      ws.send(JSON.stringify({ event: "media", streamSid: "MZ-harness-1", media: { payload: silenceFrame.toString("base64") } }));
    }
    const closed = await waitClose(ws, 15000);
    await check("conn1: bridge closes the stream after the failed turn", () => assert.equal(closed, true));
    await check("conn1: bridge sent outbound media frames (greeting + closing)", () => {
      assert.ok(outboundMedia >= 10, `expected >= 10 outbound media frames, got ${outboundMedia}`);
    });
    await check("conn1: call row outcome is 'failed' (ASR down, no Groq key)", async () => {
      assert.equal((await db.getCallBySid("CA-harness-1"))?.outcome, "failed");
    });
    await check("conn1: call row status is completed after finalise", async () => {
      // The bridge finalises in its own socket-close handler, which can
      // land a beat after the client sees the close — poll briefly
      // instead of asserting on a single read (pre-existing race in the
      // harness, not the bridge: the row always reaches completed).
      const deadline = Date.now() + 2000;
      let row = await db.getCallBySid("CA-harness-1");
      while (row?.status !== "completed" && Date.now() < deadline) {
        await sleep(50);
        row = await db.getCallBySid("CA-harness-1");
      }
      // The greeting was the canned fallback (Groq down), which the
      // TwiML route speaks without storing in history — the bridge
      // mirrors that exactly, so history stays empty here by design.
      // What must hold: the row was finalised, outcome 'failed'.
      assert.equal(row?.status, "completed");
      assert.deepEqual(await db.getCallHistory(row.id), []);
    });
  }

  // --- Connection 2: media on a never-started streamSid must not crash.
  {
    const ws = await connect();
    ws.send(JSON.stringify({ event: "connected", protocol: "Call", version: "1.0.0" }));
    ws.send(JSON.stringify({ event: "media", streamSid: "MZ-never-started", media: { payload: silenceFrame.toString("base64") } }));
    ws.send(JSON.stringify({ event: "stop", streamSid: "MZ-never-started" }));
    await waitClose(ws, 5000);
    await sleep(500);
    await check("conn2: unknown streamSid does not crash the bridge", () => {
      assert.equal(bridge.exitCode, null, `bridge exited with code ${bridge.exitCode}`);
    });
  }

  // --- Connection 3: clean stream — greeting arrives, stop closes it.
  {
    const ws = await connect();
    let outboundMedia = 0;
    ws.on("message", (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.event === "media") outboundMedia++;
      } catch { /* ignore */ }
    });
    ws.send(JSON.stringify({ event: "connected", protocol: "Call", version: "1.0.0" }));
    ws.send(JSON.stringify({
      event: "start",
      streamSid: "MZ-harness-3",
      start: { streamSid: "MZ-harness-3", callSid: "CA-harness-3", accountSid: "AC-test", customParameters: { streamToken: token3 } },
    }));
    await sleep(2000); // greeting tone is 0.6 s = 30 frames at 20 ms each
    await check("conn3: greeting media frames arrive after start", () => {
      assert.ok(outboundMedia >= 1, `expected >= 1 outbound media frame, got ${outboundMedia}`);
    });
    ws.send(JSON.stringify({ event: "stop", streamSid: "MZ-harness-3" }));
    const closed = await waitClose(ws, 5000);
    await check("conn3: stop closes the socket cleanly", () => assert.equal(closed, true));
    await sleep(300);
    await check("conn3: call row is marked completed on stop", async () => {
      const row = await db.getCallBySid("CA-harness-3");
      assert.equal(row?.outcome, "completed");
      assert.equal(row?.status, "completed");
    });
  }

  // --- Connection 4: a stream with the WRONG token is closed at once —
  // no greeting, no conversation, the call row untouched. -----------
  {
    const ws = await connect();
    let outboundMedia = 0;
    ws.on("message", (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.event === "media") outboundMedia++;
      } catch { /* ignore */ }
    });
    ws.send(JSON.stringify({ event: "connected", protocol: "Call", version: "1.0.0" }));
    ws.send(JSON.stringify({
      event: "start",
      streamSid: "MZ-harness-4",
      start: { streamSid: "MZ-harness-4", callSid: "CA-harness-4", accountSid: "AC-test", customParameters: { streamToken: "00".repeat(32) } },
    }));
    const closed = await waitClose(ws, 5000);
    await check("conn4: wrong stream token closes the socket", () => assert.equal(closed, true));
    await check("conn4: no greeting media is sent to an unauthenticated stream", () => assert.equal(outboundMedia, 0));
    await check("conn4: call row is untouched (no outcome, still in-progress)", async () => {
      const row = await db.getCallBySid("CA-harness-4");
      assert.equal(row?.outcome, "");
      assert.equal(row?.status, "in-progress");
    });
  }

  // --- Connection 5: a connection to the WRONG path is rejected at
  // once (v0.11.0, Phase 2 item 2c) — the bridge only accepts the path
  // Twilio is configured to hit (/media from MEDIA_STREAM_URL). ------
  {
    const ws = await connect("/wrong-path");
    const closed = await waitClose(ws, 5000);
    await check("conn5: wrong path is rejected (socket closed)", () => assert.equal(closed, true));
    await check("conn5: call rows untouched by a wrong-path connection", async () => {
      assert.equal((await db.getCallBySid("CA-harness-5"))?.outcome, "");
      assert.equal((await db.getCallBySid("CA-harness-5"))?.status, "in-progress");
    });
  }

  // --- Connection 6: a stream with NO token at all is closed at once —
  // the token is the proof, and its absence is not a fallback to
  // CallSid-only trust (the wrong-token case is conn4; this is the
  // missing-token case). -----------------------------------------------
  {
    const ws = await connect();
    let outboundMedia = 0;
    ws.on("message", (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.event === "media") outboundMedia++;
      } catch { /* ignore */ }
    });
    ws.send(JSON.stringify({ event: "connected", protocol: "Call", version: "1.0.0" }));
    ws.send(JSON.stringify({
      event: "start",
      streamSid: "MZ-harness-5",
      start: { streamSid: "MZ-harness-5", callSid: "CA-harness-5", accountSid: "AC-test", customParameters: {} },
    }));
    const closed = await waitClose(ws, 5000);
    await check("conn6: missing stream token closes the socket", () => assert.equal(closed, true));
    await check("conn6: no greeting media is sent without a token", () => assert.equal(outboundMedia, 0));
    await check("conn6: call row is untouched (no outcome, still in-progress)", async () => {
      const row = await db.getCallBySid("CA-harness-5");
      assert.equal(row?.outcome, "");
      assert.equal(row?.status, "in-progress");
    });
  }

  await check("bridge still alive at the end", () => assert.equal(bridge.exitCode, null));
} finally {
  if (bridge && bridge.exitCode === null) {
    bridge.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 1000));
    if (bridge.exitCode === null) bridge.kill("SIGKILL");
  }
  await teardownTestSchema(schema, db);
}

if (failures.length > 0) {
  console.log(`\nHARNESS FAILED (${failures.length}):\n- ${failures.join("\n- ")}`);
  console.log(`\n--- bridge output ---\n${bridgeOut}`);
  process.exit(1);
}
console.log("\nHARNESS PASSED");
