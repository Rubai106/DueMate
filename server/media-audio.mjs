// Pure audio helpers for the Twilio Media Streams bridge
// (server/media-bridge.mjs). No network, no Twilio, no DB — so the unit
// tests can import this file directly. Everything here is plain JS.
//
// Phone audio is G.711 mu-law: 8-bit samples at 8 kHz. Groq Whisper wants
// 16 kHz PCM WAV, and the bridge's replies have to go back as 8 kHz
// mu-law. The mu-law tables below are the standard G.711 algorithm
// (encode clips at 32635, bias 0x84); the 8→16 kHz resampler is linear
// interpolation, which is APPROXIMATE — it invents samples between real
// ones, and phone audio is noisy to begin with, so ASR accuracy over a
// Media Stream will be worse than the browser-mic demo (clean 16 kHz
// mic audio). That is a property of the phone channel, not a bug.

import { execFile, execFileSync } from "node:child_process";

// ---------------------------------------------------------------------------
// mu-law (G.711) decode: one byte -> one signed 16-bit PCM sample.
// ---------------------------------------------------------------------------

export function mulawDecodeByte(byte) {
  const u = (~byte) & 0xff;
  const sign = u & 0x80;
  const exponent = (u >> 4) & 0x07;
  const mantissa = u & 0x0f;
  let sample = ((mantissa << 3) + 0x84) << exponent;
  sample -= 0x84;
  if (sign !== 0) sample = sample === 0 ? 0 : -sample; // never return -0
  return sample;
}

/** Decode a Buffer/Uint8Array of mu-law bytes into an Int16Array of PCM. */
export function mulawDecode(bytes) {
  const out = new Int16Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) out[i] = mulawDecodeByte(bytes[i]);
  return out;
}

// ---------------------------------------------------------------------------
// mu-law (G.711) encode: one signed 16-bit PCM sample -> one byte.
// ---------------------------------------------------------------------------

export function mulawEncodeSample(sample) {
  let s = Math.trunc(sample);
  if (s > 32635) s = 32635;
  if (s < -32635) s = -32635;
  const sign = s < 0 ? 0x80 : 0;
  if (s < 0) s = -s;
  s += 0x84; // bias
  // Find the exponent: position of the highest set bit, capped at 7.
  let exponent = 7;
  for (let mask = 0x4000; (s & mask) === 0 && exponent > 0; exponent--, mask >>= 1) {
    // loop body is the condition itself
  }
  const mantissa = (s >> (exponent + 3)) & 0x0f;
  return (~(sign | (exponent << 4) | mantissa)) & 0xff;
}

/** Encode an Int16Array (or plain array) of PCM samples into mu-law bytes. */
export function mulawEncode(samples) {
  const out = Buffer.alloc(samples.length);
  for (let i = 0; i < samples.length; i++) out[i] = mulawEncodeSample(samples[i]);
  return out;
}

// ---------------------------------------------------------------------------
// 8 kHz -> 16 kHz resampling (linear interpolation, approximate — see the
// header note). Output is twice as long: out[2i] = in[i], and the odd
// samples are the midpoint of their neighbours.
// ---------------------------------------------------------------------------

export function resample8kTo16k(samples) {
  const out = new Int16Array(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    out[i * 2] = samples[i];
    const next = i + 1 < samples.length ? samples[i + 1] : samples[i];
    out[i * 2 + 1] = Math.trunc((samples[i] + next) / 2);
  }
  return out;
}

/** Wrap 16-bit mono PCM at `sampleRate` in a 44-byte WAV header. */
export function pcm16ToWav(samples, sampleRate = 16000) {
  const dataBytes = samples.length * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); // PCM format chunk size
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < samples.length; i++) buf.writeInt16LE(samples[i], 44 + i * 2);
  return buf;
}

// ---------------------------------------------------------------------------
// Voice-activity detection: mean absolute value of one 20 ms frame
// (160 samples at 8 kHz). The threshold below is a judgement call for
// noisy phone audio, not a measured constant: 300/32768 is about -41 dBFS,
// low enough to catch quiet Bangla speech, high enough that line hiss
// alone stays silent. If real calls cut off mid-word, raise it; if the
// bridge transcribes hiss as words, lower it.
// ---------------------------------------------------------------------------

export const SILENCE_THRESHOLD = 300;

/** Mean absolute PCM value of a frame — 0 for digital silence. */
export function frameMeanAbs(frame) {
  if (frame.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < frame.length; i++) sum += Math.abs(frame[i]);
  return sum / frame.length;
}

export function isSilentFrame(frame, threshold = SILENCE_THRESHOLD) {
  return frameMeanAbs(frame) < threshold;
}

// ---------------------------------------------------------------------------
// Outbound chunking: 20 ms of 8 kHz mu-law is 160 bytes per frame.
// ---------------------------------------------------------------------------

export const MULAW_FRAME_BYTES = 160;

/** Split mu-law bytes into 160-byte (20 ms) frames; the tail is dropped
 *  when it is not a full frame. */
export function chunkMulawFrames(bytes) {
  const frames = [];
  for (let i = 0; i + MULAW_FRAME_BYTES <= bytes.length; i += MULAW_FRAME_BYTES) {
    frames.push(bytes.subarray(i, i + MULAW_FRAME_BYTES));
  }
  return frames;
}

// ---------------------------------------------------------------------------
// ffmpeg: the bridge speaks with gTTS (MP3) but Twilio wants raw 8 kHz
// mu-law, and this codebase has no MP3 decoder — so ffmpeg does the
// transcode. The bridge refuses to pretend: when ffmpeg is missing it
// logs a clear error and ends the stream instead of sending silence.
// ---------------------------------------------------------------------------

let ffmpegChecked = null;

export function ffmpegAvailable() {
  if (ffmpegChecked !== null) return ffmpegChecked;
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore", timeout: 5000 });
    ffmpegChecked = true;
  } catch {
    ffmpegChecked = false;
  }
  return ffmpegChecked;
}

/** Transcode an MP3 file to raw 8 kHz mono mu-law bytes via ffmpeg.
 *  Throws when ffmpeg is missing or the transcode fails. */
export function transcodeMp3ToMulaw(mp3Path) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const child = execFile(
      "ffmpeg",
      ["-v", "error", "-i", mp3Path, "-f", "mulaw", "-ar", "8000", "-ac", "1", "-"],
      { timeout: 30000, maxBuffer: 64 * 1024 * 1024 },
      (err) => {
        if (err) reject(new Error(`ffmpeg transcode failed: ${err.message}`));
        else resolve(Buffer.concat(chunks));
      }
    );
    child.stdout.on("data", (d) => chunks.push(Buffer.from(d)));
  });
}

// ---------------------------------------------------------------------------
// Test-only stub audio: a short sine tone as mu-law bytes. The harness
// (tests/media-harness.mjs) sets MEDIA_BRIDGE_TTS_STUB=1 so the bridge
// can be exercised with no network, no gTTS and no ffmpeg — and so the
// spoken-reply path is provably sending frames, not silence.
// ---------------------------------------------------------------------------

/** Generate `seconds` of a sine tone at `freqHz` as 8 kHz mu-law bytes. */
export function generateToneMulaw(freqHz = 440, seconds = 0.6, amplitude = 12000) {
  const count = Math.floor(8000 * seconds);
  const pcm = new Int16Array(count);
  for (let i = 0; i < count; i++) {
    pcm[i] = Math.trunc(amplitude * Math.sin((2 * Math.PI * freqHz * i) / 8000));
  }
  return mulawEncode(pcm);
}
