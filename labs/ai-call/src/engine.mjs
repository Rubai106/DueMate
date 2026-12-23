// Places the call, runs the conversation and keeps an honest record of what
// the calling server actually reported.
import fs from "node:fs"; import path from "node:path"; import { randomUUID } from "node:crypto"; import { chromium } from "playwright-core";
import { RUN } from "./paths.mjs"; import { Voice } from "./voice.mjs"; import { Dialogue, isProtective } from "../../../lib/ai-call/dialogue.mjs";
export const FINAL = ["Completed", "No answer", "Busy", "Declined", "Not reachable", "Failed", "Cancelled"];

const within = (ms, p) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error("no answer in time")), ms); })]).finally(() => clearTimeout(t)); };
/** What the phone side really answered, as a status. */
export function failedStatus({ code, by, asked = false }, rang) {
  if (by === "local") return asked ? "Cancelled" : "Failed"; // not asked: the link to the calling server broke
  if (code === 486 || code === 600) return "Busy";
  if (code === 403 || code === 603) return "Declined";
  if (code === 480 || code === 408 || code === 404 || code === 503) return rang ? "No answer" : "Not reachable";
  return "Failed";
}
export class Engine {
  calls = new Map(); onChange = () => {}; voice = new Voice(); #active = null; #stopping = false; #wait = new Map();
  constructor({ base, env, listen = {} }) { this.base = base; this.env = env; this.listenOpts = listen; }
  async start() {
    fs.mkdirSync(path.join(RUN, "calls"), { recursive: true });
    await this.voice.start(); await this.#open();
  }
  async #open() {
    // Without the WebRtcHideLocalIps switch Asterisk never learns where to send audio.
    this.browser = await chromium.launch({ channel: "chrome", headless: false, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false, args: ["--autoplay-policy=no-user-gesture-required", "--window-size=420,200", "--disable-features=WebRtcHideLocalIpsWithMdns", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows"] });
    const page = this.page = await this.browser.newPage(), lost = () => { if (this.page !== page) return; this.page = null; if (this.#active && !this.#stopping) this.#fail(this.#active, new Error("the AI caller window closed")); };
    page.on("close", lost); page.on("crash", lost); this.browser.on("disconnected", lost);
    await this.page.exposeFunction("lab", (id, event, info) => this.#event(id, event, info));
    await this.page.goto(this.base + "/agent"); await this.page.click("button");
    await this.page.evaluate((p) => window.connect(p), this.env.AGENT_PASSWORD);
  }
  /** Null, or what is missing before a call can be placed: "phone" or
   *  "caller". Repairs its own window and voice between calls. */
  async ready(target = "phone") {
    if (this.#active) return "caller";
    try {
      if (!this.voice.alive) { this.voice = new Voice(); await this.voice.start(); }
      if (!this.page) { await this.browser?.close().catch(() => {}); await this.#open(); }
      if (!(await within(5000, this.page.evaluate(() => window.ready())))) return "caller";
      return (await this.reachable(target, true)) ? null : "phone";
    } catch { return "caller"; }
  }
  /** Did the phone answer the calling server within the last few seconds? */
  async reachable(target, free = false) {
    const r = await fetch(`http://127.0.0.1:8088/ari/endpoints/PJSIP/${target}`, { headers: { authorization: "Basic " + Buffer.from("station:" + this.env.AGENT_PASSWORD).toString("base64") }, signal: globalThis.AbortSignal.timeout(3000) });
    if (!r.ok) throw new Error(`calling server answered ${r.status}`);
    const e = await r.json(); return e.state === "online" && !(free && e.channel_ids?.length); // free: not still in an earlier call
  }
  /** The voice speaks and the recogniser must hear it. */
  async selfTest() {
    try {
      const wav = await this.voice.say("শুক্রবার পাঁচ হাজার টাকা দেব।"), h = await within(30000, this.page.evaluate((u) => window.selfTest(u), `${this.base}/audio/${path.basename(wav)}`));
      return h.heard?.length ? { ok: true, text: h.heard[0] } : { ok: false, why: h.error ?? "nothing was heard" };
    } catch (e) { return { ok: false, why: String(e.message ?? e).split("\n")[0] }; }
  }
  async stop() { this.#stopping = true; for (const c of this.calls.values()) clearTimeout(c.timer); this.voice.stop(); await this.browser?.close(); }

  /** key: the same key never makes a second call. */
  schedule({ key = randomUUID(), at = Date.now(), target = "phone", bill }) {
    const same = [...this.calls.values()].find((c) => c.key === key); if (same) return same;
    const c = { id: randomUUID(), key, target, bill, scheduledFor: new Date(at).toISOString(), status: "Scheduled", events: [], transcript: [], outcome: null, connectedAt: null, seconds: 0, replyMs: [] };
    this.calls.set(c.id, c); this.#set(c, "Scheduled");
    c.timer = setTimeout(() => this.#place(c).catch((e) => this.#fail(c, e)), Math.max(0, at - Date.now()));
    return c;
  }
  cancel(id) { const c = this.calls.get(id); if (!c || FINAL.includes(c.status)) return false; clearTimeout(c.timer); if (c.status === "Scheduled") this.#set(c, "Cancelled"); else { c.cancelled = true; this.#hangup(c); } return true; }
  #hangup(c) { c.asked = true; this.page?.evaluate(() => window.hangup()).catch(() => {}); }
  until(c) { return FINAL.includes(c.status) && c.saved ? Promise.resolve(c) : new Promise((k) => this.#wait.set(c.id, k)); }
  view(c) { const { timer: _t, dialogue: _d, saved: _s, listening: _l, limit: _m, ...v } = c; return v; }

  #set(c, status, note) { c.status = status; c.events.push({ at: new Date().toISOString(), status, ...(note && { note }) }); this.onChange(c); }
  #close(c) {
    if (c.saved) return; c.saved = true; clearTimeout(c.limit); if (this.#active === c) this.#active = null;
    try { fs.writeFileSync(path.join(RUN, "calls", c.id + ".json"), JSON.stringify(this.view(c), null, 2)); } catch (e) { console.error("call file not written:", e.message); }
    this.onChange(c); this.#wait.get(c.id)?.(c);
  }
  #fail(c, e) { c.error = String(e?.message ?? e); if (!FINAL.includes(c.status)) this.#set(c, "Failed", c.error); if (this.#active === c) this.page?.evaluate(() => window.hangup()).catch(() => {}); c.transcript = c.dialogue?.lines ?? []; this.#close(c); }
  async #place(c) {
    if (c.status !== "Scheduled") return;
    if (this.#active) throw new Error("another call is in progress");
    this.#active = c; c.dialogue = new Dialogue(c.bill);
    c.first = await this.voice.say(c.dialogue.start().say); // ready before the phone rings
    if (c.status !== "Scheduled") return this.#close(c);
    this.#set(c, "Calling"); await this.page.evaluate(([i, t]) => window.place(i, t), [c.id, c.target]);
    if (!c.connectedAt && !c.saved) c.limit = setTimeout(() => this.#fail(c, new Error("the calling server gave no result")), 60000); // ringing stops after 40
  }
  #event(id, event, info) {
    const c = this.calls.get(id); if (!c || FINAL.includes(c.status)) return;
    if (event === "ringing" && c.status === "Calling") this.#set(c, "Ringing");
    if (event === "connected") { clearTimeout(c.limit); c.connectedAt = new Date().toISOString(); this.#set(c, "Connected"); this.#talk(c).catch((e) => this.#fail(c, e)); }
    if (event === "failed") { this.#set(c, failedStatus({ ...info, asked: c.asked }, c.events.some((e) => e.status === "Ringing")), `${info.cause} (${info.code ?? "no code"})`); this.#close(c); }
    if (event === "ended" && !c.over) this.#ended(c, info).catch((e) => this.#fail(c, e));
  }
  async #ended(c, info) {
      c.over = true; c.seconds = Math.round((Date.now() - Date.parse(c.connectedAt)) / 1000); c.endedBy = info.by !== "local" ? "retailer" : c.asked ? "ai" : "lost";
      if (c.endedBy === "lost" && !c.dialogue.done) c.error ??= "the connection to the calling server was lost";
      // "আর ফোন করবেন না" and then hanging up at once: those words still count.
      if (c.listening && !c.dialogue.done) {
        const h = await within(1800, c.listening).catch(() => null);
        if (FINAL.includes(c.status)) return;
        // If our side ended the call, or the words were cut off, only a request that must be obeyed counts.
        if (h?.heard?.length && ((c.endedBy === "retailer" && !h.partial) || isProtective(h.heard))) { c.dialogue.hear(h.heard); for (const l of c.dialogue.lines) l.at ??= c.seconds; }
      }
      c.outcome = c.error ? null : c.dialogue.hangup(); c.transcript = c.dialogue.lines; this.#set(c, c.error ? "Failed" : "Completed", c.error); this.#close(c);
  }
  async #talk(c) {
    const d = c.dialogue, live = () => c.status === "Connected" && !c.over; let wav = c.first, spokeAt = null, end = false;
    d.lines[0].at = 0;
    await new Promise((k) => setTimeout(k, 500)); // let the audio path open
    while (live()) {
      if (spokeAt) c.replyMs.push(Date.now() - spokeAt);
      await this.page.evaluate((u) => window.say(u), `${this.base}/audio/${path.basename(wav)}`);
      if (!live()) return;
      if (end) { await new Promise((k) => setTimeout(k, 600)); return this.#hangup(c); }
      // People pause longer when they check an amount that was read to them.
      c.listening = this.page.evaluate((o) => window.listen(o), { settleMs: d.step === "readback" ? 2000 : 1400, ...this.listenOpts });
      const h = await c.listening;
      if (!live()) return; // #ended reads c.listening
      c.listening = null;
      if (h.error === "network" && !c.retried) { c.retried = true; spokeAt = null; wav = await this.voice.say("দুঃখিত, আরেকবার বলবেন?"); continue; }
      if (h.error) { // never invent what was said
        c.error = `speech recognition failed: ${h.error}`;
        await this.page.evaluate((u) => window.say(u), `${this.base}/audio/${path.basename(await this.voice.say("দুঃখিত, কারিগরি সমস্যা হয়েছে। আমরা পরে যোগাযোগ করব।"))}`);
        return this.#hangup(c);
      }
      const n = d.lines.length, r = h.heard.length && (!h.partial || isProtective(h.heard)) ? d.hear(h.heard) : d.silence(); spokeAt = h.speechEndedAt; end = r.end;
      for (const l of d.lines.slice(n)) l.at = Math.round((Date.now() - Date.parse(c.connectedAt)) / 1000);
      c.transcript = d.lines; this.onChange(c);
      if (d.done?.outcome === "no_response" && !(await this.reachable(c.target).catch(() => false))) c.error = "the connection to the phone was lost"; // not the retailer's silence
      wav = await this.voice.say(r.say);
    }
  }
}
