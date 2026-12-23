// The calling station for DueMate: asks for a due call, places it, reports
// what it heard. It decides nothing: DueMate checks the rules before the call
// and works out the result after it. Only outgoing requests, no open port.
import fs from "node:fs"; import path from "node:path"; import { startLab } from "./server.mjs"; import { RUN } from "./paths.mjs";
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

export const STATE_TEXT = { ready: "READY: the phone is connected.", phone: "NOT READY: the phone is not connected. Open Linphone and keep it on the screen.",
  caller: "NOT READY: the AI caller or the calling server is not working. Trying again.", duemate: "NOT READY: DueMate does not answer." };
/** One plain line for a start that failed. */
export const plainError = (e) => (e?.code === "EADDRINUSE" ? "Another calling station is already running on this PC. Close its window first."
  : /calling server unreachable/.test(e?.message) ? "The calling server is not running. Start it with: docker compose up -d --build --wait"
  : /ENOENT.*asterisk\.env/.test(e?.message) ? 'Run "npm run setup" first.' : /chrome/i.test(e?.message) && /not found|install/i.test(e?.message) ? "Google Chrome is not installed." : String(e?.message ?? e).split("\n")[0]);
export function startStation({ url, secret, target = "phone", engine, pollMs = 3000, log = () => {}, onState = () => {}, outbox = path.join(RUN, "outbox") }) {
  const address = checkSettings({ url, secret, target }); let on = true, active = null, shown; fs.mkdirSync(outbox, { recursive: true });
  async function send(body, tries = 1, ms = 10000) {
    for (let k = 1; ; k++) {
      try {
        const r = await fetch(address, { method: "POST", headers: { "content-type": "application/json", "x-ai-call-secret": secret }, body: JSON.stringify(body), signal: globalThis.AbortSignal.timeout(ms) });
        if (r.status >= 500) throw new Error(`DueMate answered ${r.status}`);
        // Refused: only DueMate's own verdict. A sign-in page or a proxy may answer too.
        const b = await r.json().catch(() => null); if (r.ok && b) return b;
        throw Object.assign(new Error(b?.error ?? `answer ${r.status}`), { refused: [400, 404, 413].includes(r.status) && !!b?.error });
      } catch (e) { if (e.refused || k >= tries) throw e; await pause(Math.min(1000 * 2 ** k, 15000)); }
    }
  }
  // The last report is kept on disk until DueMate has it: it may hold a
  // request to stop. Only ever sent to the address it was meant for.
  async function deliver(name, report) {
    const file = path.join(outbox, name + ".json"); fs.writeFileSync(file, JSON.stringify({ address, report }));
    try { await send(report, 8); } catch (e) { if (!e.refused) throw e; log(`refused: ${e.message}`); }
    fs.rmSync(file, { force: true });
  }
  async function leftovers() {
    for (const f of fs.readdirSync(outbox).filter((x) => x.endsWith(".json"))) {
      const file = path.join(outbox, f); let m = null; try { m = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* damaged: removed below */ }
      if (m && m.address !== address) continue;
      if (m) try { await send(m.report); } catch (e) { if (!e.refused) return; }
      fs.rmSync(file, { force: true });
    }
  }
  async function run(job) {
    const c = engine.schedule({ key: `duemate-${job.id}-${job.lease}`, target, bill: job.brief }); let stopping = false, sent = "", closed = false;
    const state = () => ({ action: "report", id: job.id, lease: job.lease, ...(["Ringing", "Connected"].includes(c.status) && { status: c.status.toLowerCase() }), turns: turnsOf(c.transcript) });
    active = () => { stopping = closed = true; engine.cancel(c.id); };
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
    active = null;
    await deliver(`${job.id}-${job.lease}`, { ...state(), ...(c.connectedAt && { status: "connected" }), end: cut ? "Cancelled" : c.status, note: c.status === "Failed" ? "The call broke off because of a technical problem. Nothing was recorded." : cut && closed ? "The calling computer was closed before the call ended." : undefined });
    log(`call ${job.id}: ${cut ? "Cancelled" : c.status}`);
    return c;
  }
  const loop = (async () => {
    while (on) {
      // The phone and this caller are checked before asking for a call, never
      // after: a call that was handed over is counted and never repeated.
      const waits = (await engine.ready?.(target)) ?? null; let state = waits ?? "ready";
      if (!on) break;
      await leftovers();
      try {
        // A claim gets longer to answer: a late answer would be a lost call.
        const { call } = await send({ action: "claim", ...(waits && { waits }) }, 1, 30000);
        if (call && !on) await send({ action: "report", id: call.id, lease: call.lease, end: "Cancelled", turns: [], note: "The calling computer was closed, so no call was made." });
        else if (call) { log(`call ${call.id}: dialling ${target}`); await run(call); }
      } catch (e) { state = "duemate"; log(e.message); }
      if (on && state !== shown) onState(shown = state);
      if (!on) break;
      await pause(pollMs);
    }
  })();
  /** Hangs up a running call and reports it, within five seconds. */
  return { stop: async () => { on = false; active?.(); await Promise.race([loop, pause(5000)]); } };
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const o = { url: process.env.DUEMATE_URL ?? "http://127.0.0.1:3000", secret: process.env.AI_CALL_STATION_SECRET, target: process.env.CALL_TARGET ?? "phone" };
  try { checkSettings(o); } catch (e) { console.error(e.message); process.exit(1); }
  const line = (m) => console.log(new Date().toLocaleTimeString("en-GB"), m), lab = await startLab({ port: 4012 }).catch((e) => { console.error(plainError(e)); process.exit(1); });
  const station = startStation({ ...o, engine: lab.engine, log: line, onState: (s) => line(STATE_TEXT[s]) });
  console.log(`Calling station started for ${new URL(o.url).origin}. Leave this window open.`);
  let closing = false;
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"]) process.on(s, async () => { if (closing) return; closing = true; await station.stop(); await lab.stop(); process.exit(0); });
}
