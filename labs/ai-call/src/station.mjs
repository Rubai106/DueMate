// The calling station for DueMate: asks for a due call, places it, reports
// what it heard. It decides nothing: DueMate checks the rules before the call
// and works out the result after it. Only outgoing requests, no open port.
import path from "node:path"; import { startLab } from "./server.mjs";
const pause = (ms) => new Promise((k) => setTimeout(k, ms));

/** The retailer's side only: every guess, or that nothing was heard. */
export const turnsOf = (lines) => lines.filter((l) => l.who === "retailer").map((l) => (l.silent ? { silent: true } : { heard: [l.text, ...(l.alternatives ?? [])].slice(0, 5).map((h) => h.slice(0, 300)) }));

export function checkSettings({ url, secret, target }) {
  let u; try { u = new URL(url); } catch { throw new Error("Set DUEMATE_URL to DueMate's address."); }
  if (u.protocol !== "https:" && !["127.0.0.1", "localhost"].includes(u.hostname)) throw new Error("DUEMATE_URL must be https (or this PC).");
  if (!secret || secret.length < 32) throw new Error("Set AI_CALL_STATION_SECRET (32 characters or more), the same as in DueMate.");
  if (!["phone", "sim"].includes(target)) throw new Error("CALL_TARGET must be phone or sim.");
  return u.origin + "/api/ai-calls/station";
}

export function startStation({ url, secret, target = "phone", engine, pollMs = 3000, log = () => {} }) {
  const address = checkSettings({ url, secret, target }); let on = true;
  async function send(body, tries = 1) {
    for (let k = 1; ; k++) {
      try {
        const r = await fetch(address, { method: "POST", headers: { "content-type": "application/json", "x-ai-call-secret": secret }, body: JSON.stringify(body), signal: globalThis.AbortSignal.timeout(10000) });
        if (r.status >= 500) throw new Error(`DueMate answered ${r.status}`);
        const b = await r.json(); if (!r.ok) throw Object.assign(new Error(b.error ?? r.status), { refused: true }); return b;
      } catch (e) { if (e.refused || k >= tries) throw e; await pause(Math.min(1000 * 2 ** k, 15000)); }
    }
  }
  async function run(job) {
    const c = engine.schedule({ key: `duemate-${job.id}-${job.lease}`, target, bill: job.brief }); let stopping = false, sent = "";
    const state = () => ({ action: "report", id: job.id, lease: job.lease, ...(["Ringing", "Connected"].includes(c.status) && { status: c.status.toLowerCase() }), turns: turnsOf(c.transcript) });
    const finished = engine.until(c); let over = false; finished.then(() => { over = true; });
    for (let beat = 0; !over; beat++) { // changes at once, otherwise a sign of life every five seconds
      const s = state(), key = JSON.stringify(s);
      if (key !== sent || beat % 10 === 0) {
        const r = await send(s).catch((e) => { log(`not reported: ${e.message}`); return null; });
        if (r) { sent = key; if (r.cancel && !stopping && !over) { stopping = true; engine.cancel(c.id); } }
      }
      await Promise.race([finished, pause(500)]);
    }
    const cut = stopping && (!c.outcome || c.outcome.outcome === "hung_up");
    await send({ ...state(), end: cut ? "Cancelled" : c.status, note: c.status === "Failed" ? "The call broke off because of a technical problem. Nothing was recorded." : undefined }, 8);
    log(`call ${job.id}: ${cut ? "Cancelled" : c.status}`);
    return c;
  }
  const loop = (async () => {
    while (on) {
      try { const { call } = await send({ action: "claim" }); if (call) { log(`call ${call.id}: dialling ${target}`); await run(call); } } catch (e) { log(e.message); }
      await pause(pollMs);
    }
  })();
  return { stop: async () => { on = false; await loop; } };
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const o = { url: process.env.DUEMATE_URL ?? "http://127.0.0.1:3000", secret: process.env.AI_CALL_STATION_SECRET, target: process.env.CALL_TARGET ?? "phone" };
  try { checkSettings(o); } catch (e) { console.error(e.message); process.exit(1); }
  const lab = await startLab({ port: 4012 }), station = startStation({ ...o, engine: lab.engine, log: (m) => console.log(new Date().toLocaleTimeString("en-GB"), m) });
  console.log(`Calling station ready for ${new URL(o.url).origin}. Leave this window open.`);
  process.on("SIGINT", async () => { await station.stop(); await lab.stop(); process.exit(0); });
}
