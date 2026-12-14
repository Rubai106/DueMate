// Twilio Media Streams bridge — a SEPARATE process from the Next.js app.
//
//   npm run ws            (node server/media-bridge.mjs)
//   MEDIA_BRIDGE_PORT     (default 8080, listens on 0.0.0.0)
//   DATABASE_URL          (the same Postgres database as the app)
//   MEDIA_BRIDGE_TTS_STUB=1  (test only: speak a sine tone instead of
//                             gTTS + ffmpeg, so the harness runs offline)
//
// How a live call flows: the app places the call with
// POST /api/call/outbound { mode: "media-stream" }, Twilio fetches
// /api/call/media-twiml (a <Stream> pointing at this bridge), and Twilio
// opens a WebSocket here speaking the Media Streams protocol:
//
//   connected -> start (streamSid, CallSid) -> media frames (base64 mu-law
//   8 kHz) -> stop
//
// The `start` event must carry the per-call stream token as a custom
// parameter (`streamToken`): it was minted when the call row was created
// and handed to Twilio by /api/call/media-twiml. The bridge verifies it
// against the stored token before accepting the stream — a connection
// that only knows a CallSid is closed without touching the call row.
// The token value is never logged.
//
// Audio in: mu-law is decoded to 16-bit PCM, resampled 8 kHz -> 16 kHz
// (linear interpolation — approximate, phone audio is noisy, so ASR here
// is worse than the browser-mic demo), buffered until ~0.8 s of silence,
// wrapped in a WAV header and sent to Groq Whisper. The transcribed
// Bangla text goes through the SAME brain as the Gather loop
// (runCallTurn in lib/call.ts), and the action is applied EXACTLY like
// app/api/call/twiml/route.ts does: PROMISE -> lock + outcome
// 'promise_locked', DISPUTE -> open in the retailer's words + 'dispute',
// stop request -> permission off + 'opted_out', 8-turn cap.
//
// Audio out: the reply is spoken with the existing gTTS path
// (synthesizeSpeechFile -> MP3 file), transcoded MP3 -> 8 kHz mono mu-law
// with ffmpeg (this codebase has NO MP3 decoder and must not gain a
// hand-rolled one), and chunked into 20 ms frames (160 bytes each) sent
// as `media` messages. When ffmpeg is missing the bridge logs a clear
// error and ends the stream cleanly instead of pretending audio was sent.
//
// No real Twilio call can be placed without credentials — that gate lives
// in lib/phone.ts, not here; this bridge only ever handles a stream
// Twilio opened after the app placed the call. Nothing here settles an
// invoice or records a payment.

import { WebSocketServer } from "ws";
import { timingSafeEqual } from "node:crypto";

import {
  getCallBySid,
  getCall,
  getCallHistory,
  appendCallTurn,
  setCallOutcome,
  setPermission,
  openDispute,
  createEscalation,
  updateCallStatus,
} from "../lib/db.ts";
import {
  runCallTurn,
  greetingFallback,
  isStopRequest,
  lockAgreedPromise,
  canPhoneCall,
} from "../lib/call.ts";
import { groqTranscribeWithUsage } from "../lib/groq.ts";
import { recordUsage } from "../lib/intelligence-db.ts";
import { getPool } from "../lib/db.ts";
import { randomUUID } from "node:crypto";
import { synthesizeSpeechFile, speechFilePath } from "../lib/tts-audio.ts";
import {
  mulawDecode,
  mulawEncode,
  resample8kTo16k,
  pcm16ToWav,
  frameMeanAbs,
  SILENCE_THRESHOLD,
  MULAW_FRAME_BYTES,
  chunkMulawFrames,
  ffmpegAvailable,
  transcodeMp3ToMulaw,
  generateToneMulaw,
} from "./media-audio.mjs";

const PORT = Number(process.env.MEDIA_BRIDGE_PORT ?? 8080);
const TTS_STUB = process.env.MEDIA_BRIDGE_TTS_STUB === "1";
// --- Connection hardening (v0.11.0, Phase 2 item 2c) ---------------------
// PATH: only the path Twilio is configured to hit is accepted. It comes
// from MEDIA_STREAM_URL (the same env the app's media-twiml route
// reads — e.g. wss://host:8080/media → "/media"), or from a dedicated
// MEDIA_BRIDGE_PATH override; default "/media". Anything else is closed
// at once (1008) before any session exists. The per-call stream token
// stays the proof of identity — the path only narrows the surface.
// MAX PAYLOAD: 64 KiB per message (a Twilio media frame is ~160 bytes
// of audio in a small JSON envelope; 64 KiB is far above any legitimate
// frame and stops a client flooding the bridge with giant messages).
// MAX CONNECTIONS: 10 concurrent streams. A distributor's live calls
// are a handful at most; above that the bridge refuses (1013) instead
// of letting one client exhaust it.
const EXPECTED_PATH = (() => {
  const override = (process.env.MEDIA_BRIDGE_PATH ?? "").trim();
  if (override) return override.startsWith("/") ? override : `/${override}`;
  try {
    const u = (process.env.MEDIA_STREAM_URL ?? "").trim();
    if (u) return new URL(u).pathname || "/media";
  } catch {
    // Unparseable MEDIA_STREAM_URL: fall through to the default.
  }
  return "/media";
})();
const MAX_PAYLOAD_BYTES = 64 * 1024;
const MAX_CONNECTIONS = 10;
const MAX_TURNS = 8;
// ~0.8 s of silence ends an utterance: 40 frames x 20 ms.
const SILENCE_FRAMES_TO_END = 40;
// Never buffer more than 15 s of audio for one utterance.
const MAX_UTTERANCE_SAMPLES = 8000 * 15;
const GOODBYE_NO_ANSWER = "শুনতে পেলাম না। পরে আবার চেষ্টা করব। ধন্যবাদ।";
const GOODBYE_OPT_OUT = "দুঃখিত, আর ফোন করব না। ধন্যবাদ।";
const GOODBYE_AI_DOWN = "দুঃখিত, লাইনটি এখন কাজ করছে না। পরে আবার চেষ্টা করব। ধন্যবাদ।";
const PROMISE_BLOCKED =
  "ধন্যবাদ। আপনার প্রস্তাবটি একজন মানুষকে জানাচ্ছি, তিনি শীঘ্রই আপনাকে ফোন করবেন।";

const log = (...args) => console.log(`[media-bridge ${new Date().toISOString()}]`, ...args);

// ---------------------------------------------------------------------------
// Speaking: text -> 8 kHz mu-law bytes.
// ---------------------------------------------------------------------------

async function textToMulaw(text) {
  if (TTS_STUB) return generateToneMulaw(440, 0.6);
  if (!ffmpegAvailable()) {
    throw new Error("ffmpeg is not installed on this host — cannot transcode the spoken reply to mu-law (see DEPLOY.md)");
  }
  const id = await synthesizeSpeechFile(text);
  const mp3 = speechFilePath(id);
  if (!mp3) throw new Error("could not resolve synthesised speech file");
  return transcodeMp3ToMulaw(mp3);
}

// ---------------------------------------------------------------------------
// One live stream.
// ---------------------------------------------------------------------------

class StreamSession {
  constructor(ws) {
    this.ws = ws;
    this.callSid = null;
    this.streamSid = null;
    this.callId = null;
    this.invoiceId = null;
    this.shopId = null;
    this.pcm = []; // decoded 8 kHz PCM samples for the current utterance
    this.silentFrames = 0;
    this.speechSeen = false;
    this.noInputCount = 0;
    this.userTurns = 0;
    this.lastAssistantReply = null;
    this.ended = false;
    this.closed = false; // socket actually closed (stops the audio pump)
    this.finalized = false;
    this.outQueue = []; // mu-law frames waiting to be sent, 20 ms apart
    this.pumpRunning = false;
    this.processing = false; // one utterance at a time through the brain
  }

  send(obj) {
    if (this.ws.readyState === 1) this.ws.send(JSON.stringify(obj));
  }

  // Pace outbound audio at real-time speed: one 20 ms frame every 20 ms.
  // Frames queue up; the pump drains them in order.
  queueAudio(mulawBytes) {
    for (const frame of chunkMulawFrames(mulawBytes)) this.outQueue.push(frame);
    this.pump();
  }

  pump() {
    if (this.pumpRunning) return;
    this.pumpRunning = true;
    const tick = () => {
      if (this.closed || this.ws.readyState !== 1) {
        this.pumpRunning = false;
        return;
      }
      const frame = this.outQueue.shift();
      if (!frame) {
        this.pumpRunning = false;
        return;
      }
      this.send({ event: "media", streamSid: this.streamSid, media: { payload: frame.toString("base64") } });
      setTimeout(tick, 20);
    };
    setTimeout(tick, 0);
  }

  async speak(text) {
    try {
      const bytes = await textToMulaw(text);
      if (bytes.length === 0) {
        log(`stream ${this.streamSid}: empty audio for reply, sending nothing`);
        return;
      }
      this.queueAudio(bytes);
    } catch (err) {
      // No pretending: the retailer hears nothing, so end the call
      // cleanly and say why in the log instead of sending silence.
      log(`stream ${this.streamSid}: could not speak reply (${err.message}) — ending stream`);
      await this.end();
    }
  }

  /** End the stream at once: drop any queued audio and close the
   *  socket. Used when the call is already over (stop, no call row) or
   *  when there is nothing worth playing. */
  async end() {
    if (this.ended) return;
    this.ended = true;
    this.closed = true;
    this.outQueue = [];
    try {
      this.ws.close();
    } catch {
      // already gone
    }
  }

  /** End after the spoken reply has actually been heard: wait for the
   *  queued audio to drain (20 ms per frame, capped at 30 s) and only
   *  then close. The Gather loop plays its closing line before
   *  <Hangup/>; hanging up here first would cut the reply off mid-word.
   *  New inbound audio is ignored once draining starts. */
  async drainAndClose() {
    if (this.ended) return;
    this.ended = true;
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      if (this.outQueue.length === 0 && !this.pumpRunning) break;
      if (this.ws.readyState !== 1) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    this.closed = true;
    try {
      this.ws.close();
    } catch {
      // already gone
    }
  }

  /** Mark the call row finished when the stream ends, but never
   *  overwrite an outcome the conversation already set (promise_locked,
   *  dispute, opted_out, failed, …). Mirrors applyCallStatusUpdate. */
  async finalize() {
    if (this.finalized || !this.callId) return;
    this.finalized = true;
    const call = await getCall(this.callId);
    if (!call) return;
    if (call.twilio_sid) await updateCallStatus(call.twilio_sid, "completed");
    if (!call.outcome) await setCallOutcome(this.callId, "completed");
    const fresh = await getCall(this.callId);
    log(`stream ${this.streamSid}: call ${call.twilio_sid} finalised (outcome ${fresh?.outcome})`);
  }

  // -- stream setup -------------------------------------------------------

  async onStart(msg) {
    this.streamSid = msg.streamSid ?? null;
    this.callSid = msg.start?.callSid ?? msg.callSid ?? this.callSid;
    const params = msg.start?.customParameters ?? {};
    // Log parameter NAMES only — the values include the stream token,
    // which must never land in a log.
    log(`stream ${this.streamSid}: started, CallSid ${this.callSid}, params [${Object.keys(params).join(",")}]`);

    const call = this.callSid ? await getCallBySid(this.callSid) : null;
    if (!call) {
      log(`stream ${this.streamSid}: no call row for CallSid ${this.callSid} — ending stream`);
      await this.end();
      return;
    }
    // The stream token proves this connection is the Twilio stream for
    // this call: it was minted when the call row was created and handed
    // to Twilio as a <Stream> custom parameter by /api/call/media-twiml.
    // A bare CallSid is not proof — anyone who knows one could otherwise
    // connect and drive the conversation, locking promises. Missing,
    // empty or mismatched token: close the socket, touch nothing.
    const presented = params.streamToken ?? params.stream_token ?? null;
    const stored = call.stream_token ?? "";
    const tokenOk =
      typeof presented === "string" &&
      presented.length > 0 &&
      stored.length > 0 &&
      presented.length === stored.length &&
      timingSafeEqual(Buffer.from(presented), Buffer.from(stored));
    if (!tokenOk) {
      log(`stream ${this.streamSid}: bad or missing stream token for CallSid ${this.callSid} — ending stream`);
      await this.end();
      return;
    }
    this.callId = call.id;
    this.invoiceId = call.invoice_id;
    this.shopId = call.shop_id;

    // Greeting, exactly like the TwiML route's first hit: the brain's
    // first reply, or the canned Bangla greeting when Groq is down.
    const turn = await runCallTurn(this.invoiceId, []);
    const gate = await canPhoneCall(this.invoiceId);
    const greeting = turn.ok ? turn.reply : gate.ok ? await greetingFallback(gate.invoice, gate.shop) : null;
    if (!greeting) {
      log(`stream ${this.streamSid}: no greeting available — ending stream`);
      await this.end();
      return;
    }
    if (turn.ok) await appendCallTurn(this.callId, "assistant", turn.reply);
    this.lastAssistantReply = greeting;
    await this.speak(greeting);
  }

  // -- inbound audio ------------------------------------------------------

  onMedia(msg) {
    const sid = msg.streamSid ?? null;
    if (!this.streamSid || sid !== this.streamSid) {
      // Twilio only sends media after start, but a stray frame (or a
      // test client) must never crash the bridge — log and drop it.
      log(`unknown streamSid on media frame (got ${sid}, expected ${this.streamSid}) — ignoring`);
      return;
    }
    if (this.ended || this.processing) return;
    let payload;
    try {
      payload = Buffer.from(msg.media?.payload ?? "", "base64");
    } catch {
      return;
    }
    if (payload.length === 0) return;
    const pcm = mulawDecode(payload);
    for (let i = 0; i < pcm.length; i += MULAW_FRAME_BYTES) {
      const frame = pcm.subarray(i, Math.min(i + MULAW_FRAME_BYTES, pcm.length));
      if (frame.length === 0) continue;
      const energy = frameMeanAbs(frame);
      if (energy < SILENCE_THRESHOLD) {
        this.silentFrames++;
      } else {
        this.silentFrames = 0;
        this.speechSeen = true;
      }
      for (let j = 0; j < frame.length; j++) this.pcm.push(frame[j]);
      if (this.pcm.length > MAX_UTTERANCE_SAMPLES) {
        // Retailer talked for 15 s straight — flush what we have rather
        // than buffering forever.
        void this.flushUtterance();
        return;
      }
      if (this.silentFrames >= SILENCE_FRAMES_TO_END && this.pcm.length > 0) {
        void this.flushUtterance();
        return;
      }
    }
  }

  async flushUtterance() {
    if (this.processing || this.ended || !this.callId) return;
    const samples = Int16Array.from(this.pcm);
    const speechSeen = this.speechSeen;
    this.pcm = [];
    this.silentFrames = 0;
    this.speechSeen = false;
    if (samples.length === 0) return;
    this.processing = true;
    try {
      await this.handleUtterance(samples, speechSeen);
    } finally {
      this.processing = false;
    }
  }

  async handleUtterance(samples, speechSeen) {
    // Silence only — the retailer said nothing. One retry, then give up
    // politely, mirroring the TwiML route's no-input counting.
    if (!speechSeen) {
      this.noInputCount++;
      if (this.noInputCount >= 2) {
        await setCallOutcome(this.callId, "no_answer");
        await this.speak(GOODBYE_NO_ANSWER);
        await this.drainAndClose();
        return;
      }
      if (this.lastAssistantReply) await this.speak(this.lastAssistantReply);
      return;
    }

    let text = "";
    try {
      const wav = pcm16ToWav(resample8kTo16k(samples), 16000);
      const transcription = await groqTranscribeWithUsage(wav, "utterance.wav");
      text = transcription.text.trim();
      // Meter ASR with provider duration (null = unknown, never 0).
      try {
        const shopRow = (await getPool().query("SELECT distributor_id FROM shops WHERE id=$1", [this.shopId])).rows[0];
        await recordUsage({
          distributorId: shopRow?.distributor_id ?? null, provider: "groq", model: transcription.model,
          feature: "phone_call", requestType: "asr", success: true,
          audioSeconds: transcription.audioSeconds, idempotencyKey: randomUUID(),
        });
      } catch { /* metering best-effort */ }
    } catch (err) {
      log(`stream ${this.streamSid}: transcription failed (${err.message})`);
      await setCallOutcome(this.callId, "failed");
      await this.speak(GOODBYE_AI_DOWN);
      await this.drainAndClose();
      return;
    }
    if (!text) {
      this.noInputCount++;
      if (this.noInputCount >= 2) {
        await setCallOutcome(this.callId, "no_answer");
        await this.speak(GOODBYE_NO_ANSWER);
        await this.drainAndClose();
        return;
      }
      if (this.lastAssistantReply) await this.speak(this.lastAssistantReply);
      return;
    }

    this.noInputCount = 0;
    this.userTurns++;
    await appendCallTurn(this.callId, "user", text);
    log(`stream ${this.streamSid}: retailer said ${JSON.stringify(text)}`);

    if (isStopRequest(text)) {
      await setPermission(this.shopId, false, { capturedBy: "retailer" });
      await setCallOutcome(this.callId, "opted_out");
      await this.speak(GOODBYE_OPT_OUT);
      await this.drainAndClose();
      return;
    }

    const history = await getCallHistory(this.callId);
    const turn = await runCallTurn(this.invoiceId, history);
    if (!turn.ok) {
      await setCallOutcome(this.callId, "failed");
      await this.speak(GOODBYE_AI_DOWN);
      await this.drainAndClose();
      return;
    }
    await appendCallTurn(this.callId, "assistant", turn.reply);
    this.lastAssistantReply = turn.reply;

    if (turn.action.type === "PROMISE") {
      // E1 (Batch 2, v0.13.0, audit J-P0-07): pass the call transcript
      // — history is already in hand from runCallTurn — so the
      // repeat-back gate inside lockAgreedPromise can check it, exactly
      // as the TwiML Gather loop does. Without it a marker with no
      // confirmed repeat-back could lock on this path.
      const lock = await lockAgreedPromise(this.invoiceId, turn.action.date, turn.action.amount, history);
      if (lock.ok) {
        await setCallOutcome(this.callId, "promise_locked");
        await this.speak(turn.reply);
        await this.drainAndClose();
        return;
      }
      // The model agreed, but the lock rules say no — never confirm a
      // promise that was not locked. Hand it to a person instead.
      await setCallOutcome(this.callId, "promise_blocked");
      await createEscalation(
        this.invoiceId,
        `Phone call (live media stream): retailer agreed ${turn.action.date} but the promise could not be locked — ${lock.error}`
      );
      await this.speak(PROMISE_BLOCKED);
      await this.drainAndClose();
      return;
    }

    if (turn.action.type === "DISPUTE") {
      const detail = turn.action.detail?.trim() || text;
      await openDispute(this.invoiceId, `Retailer on phone call: "${detail}"`, "OTHER");
      await setCallOutcome(this.callId, "dispute");
      await this.speak(turn.reply);
      await this.drainAndClose();
      return;
    }

    // No agreement, no dispute — keep talking, up to MAX_TURNS turns.
    await this.speak(turn.reply);
    if (this.userTurns >= MAX_TURNS) {
      await setCallOutcome(this.callId, "completed");
      await this.drainAndClose();
    }
  }

  // -- protocol events ----------------------------------------------------

  async onMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      log("ignoring non-JSON message");
      return;
    }
    switch (msg.event) {
      case "connected":
        this.callSid = msg.callSid ?? msg.CallSid ?? this.callSid;
        log(`connected: CallSid ${this.callSid}`);
        break;
      case "start":
        await this.onStart(msg);
        break;
      case "media":
        this.onMedia(msg);
        break;
      case "mark":
      case "clear":
        // Twilio bookkeeping / buffer-clear events: nothing to do.
        break;
      case "stop":
        // The caller hung up: close cleanly and let finalize() mark the
        // outcome. Do NOT flush a partial utterance here — acting on
        // half-heard speech after hangup could lock a promise the
        // retailer never finished agreeing to.
        log(`stream ${this.streamSid}: stop received`);
        await this.end();
        break;
      default:
        log(`ignoring unknown event ${JSON.stringify(msg.event)}`);
        break;
    }
  }
}

// ---------------------------------------------------------------------------
// Server.
// ---------------------------------------------------------------------------

const wss = new WebSocketServer({ host: "0.0.0.0", port: PORT, maxPayload: MAX_PAYLOAD_BYTES });

wss.on("connection", (ws, req) => {
  // Path restriction first: Twilio connects to MEDIA_STREAM_URL, whose
  // path is EXPECTED_PATH. A connection anywhere else is closed before
  // any session exists — it never reaches the token check or the brain.
  let pathname = "";
  try {
    pathname = new URL(req.url ?? "/", "http://localhost").pathname;
  } catch {
    pathname = "";
  }
  if (pathname !== EXPECTED_PATH) {
    log(`rejecting connection to unexpected path ${JSON.stringify(pathname)} (expected ${EXPECTED_PATH})`);
    ws.close(1008, "unexpected path");
    return;
  }
  // Connection cap: refuse rather than exhaust.
  if (wss.clients.size > MAX_CONNECTIONS) {
    log(`rejecting connection: ${wss.clients.size} streams already open (max ${MAX_CONNECTIONS})`);
    ws.close(1013, "too many connections");
    return;
  }
  const session = new StreamSession(ws);
  log(`new connection from ${req.socket.remoteAddress} (${req.url})`);
  ws.on("message", (data) => {
    session.onMessage(data).catch((err) => log(`message handler error: ${err.message}`));
  });
  ws.on("close", () => {
    session.finalize().catch((err) => log(`finalize error: ${err.message}`));
    log(`connection closed (stream ${session.streamSid})`);
  });
  ws.on("error", (err) => log(`socket error: ${err.message}`));
});

wss.on("listening", () => {
  log(`media bridge listening on 0.0.0.0:${PORT} (path: ${EXPECTED_PATH} only — Twilio connects to MEDIA_STREAM_URL; max ${MAX_CONNECTIONS} streams, max message ${MAX_PAYLOAD_BYTES} bytes)`);
  log(`DATABASE_URL: ${process.env.DATABASE_URL ? "set" : "MISSING — the bridge cannot reach the database"}`);
  log(`GROQ_API_KEY: ${process.env.GROQ_API_KEY ? "set" : "MISSING — transcription and the call brain will fail"}`);
  log(`ffmpeg: ${ffmpegAvailable() ? "present — spoken replies will be transcoded" : "MISSING — spoken replies unavailable, streams will end cleanly instead (see DEPLOY.md)"}`);
  log(`TTS stub: ${TTS_STUB ? "ON (test tone instead of gTTS/ffmpeg)" : "off"}`);
  log(`node: ${process.version} — bridge imports lib/*.ts via Node type-stripping`);
});

// Keep the ffmpeg probe honest at startup even if nothing is ever spoken.
ffmpegAvailable();

process.on("SIGTERM", () => {
  log("SIGTERM — closing");
  wss.close(() => process.exit(0));
});
process.on("SIGINT", () => {
  log("SIGINT — closing");
  wss.close(() => process.exit(0));
});
