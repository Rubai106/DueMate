// Places the call, runs the conversation and keeps an honest record of what
// the calling server actually reported.
import fs from "node:fs"; import path from "node:path"; import { randomUUID } from "node:crypto"; import { chromium } from "playwright-core";
import { RUN } from "./paths.mjs"; import { Voice } from "./voice.mjs"; import { Dialogue } from "../../../lib/ai-call/dialogue.mjs";
export const FINAL = ["Completed", "No answer", "Busy", "Declined", "Not reachable", "Failed", "Cancelled"];

/** What the phone side really answered, as a status. */
export function failedStatus({ code, by }, rang) {
  if (by === "local") return "Cancelled";
  if (code === 486 || code === 600) return "Busy";
  if (code === 403 || code === 603) return "Declined";
  if (code === 480 || code === 408 || code === 404 || code === 503) return rang ? "No answer" : "Not reachable";
  return "Failed";
}
export class Engine {
  calls = new Map(); onChange = () => {}; voice = new Voice(); #active = null; #wait = new Map();
  constructor({ base, env, listen = {} }) { this.base = base; this.env = env; this.listenOpts = listen; }
  async start() {
    fs.mkdirSync(path.join(RUN, "calls"), { recursive: true });
    await this.voice.start();
    // Without the WebRtcHideLocalIps switch Asterisk never learns where to send audio.
    this.browser = await chromium.launch({ channel: "chrome", headless: false, args: ["--autoplay-policy=no-user-gesture-required", "--window-size=420,200", "--disable-features=WebRtcHideLocalIpsWithMdns", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows"] });
    this.page = await this.browser.newPage();
    await this.page.exposeFunction("lab", (id, event, info) => this.#event(id, event, info));
    await this.page.goto(this.base + "/agent"); await this.page.click("button");
    await this.page.evaluate((p) => window.connect(p), this.env.AGENT_PASSWORD);
  }
  async stop() { for (const c of this.calls.values()) clearTimeout(c.timer); this.voice.stop(); await this.browser?.close(); }

  /** key: the same key never makes a second call. */
  schedule({ key = randomUUID(), at = Date.now(), target = "phone", bill }) {
    const same = [...this.calls.values()].find((c) => c.key === key); if (same) return same;
    const c = { id: randomUUID(), key, target, bill, scheduledFor: new Date(at).toISOString(), status: "Scheduled", events: [], transcript: [], outcome: null, connectedAt: null, seconds: 0, replyMs: [] };
    this.calls.set(c.id, c); this.#set(c, "Scheduled");
    c.timer = setTimeout(() => this.#place(c).catch((e) => this.#fail(c, e)), Math.max(0, at - Date.now()));
    return c;
  }
  cancel(id) { const c = this.calls.get(id); if (!c || FINAL.includes(c.status)) return false; clearTimeout(c.timer); if (c.status === "Scheduled") this.#set(c, "Cancelled"); else this.page.evaluate(() => window.hangup()); return true; }
  until(c) { return FINAL.includes(c.status) && c.saved ? Promise.resolve(c) : new Promise((k) => this.#wait.set(c.id, k)); }
  view(c) { const { timer: _t, dialogue: _d, saved: _s, ...v } = c; return v; }

  #set(c, status, note) { c.status = status; c.events.push({ at: new Date().toISOString(), status, ...(note && { note }) }); this.onChange(c); }
  #close(c) {
    if (c.saved) return; c.saved = true; if (this.#active === c) this.#active = null;
    fs.writeFileSync(path.join(RUN, "calls", c.id + ".json"), JSON.stringify(this.view(c), null, 2)); this.onChange(c); this.#wait.get(c.id)?.(c);
  }
  #fail(c, e) { c.error = String(e?.message ?? e); if (!FINAL.includes(c.status)) this.#set(c, "Failed", c.error); this.page?.evaluate(() => window.hangup()).catch(() => {}); this.#close(c); }
  async #place(c) {
    if (c.status !== "Scheduled") return;
    if (this.#active) throw new Error("another call is in progress");
    this.#active = c; c.dialogue = new Dialogue(c.bill);
    c.first = await this.voice.say(c.dialogue.start().say); // ready before the phone rings
    if (c.status !== "Scheduled") return this.#close(c);
    this.#set(c, "Calling"); await this.page.evaluate(([i, t]) => window.place(i, t), [c.id, c.target]);
  }
  #event(id, event, info) {
    const c = this.calls.get(id); if (!c || FINAL.includes(c.status)) return;
    if (event === "ringing" && c.status === "Calling") this.#set(c, "Ringing");
    if (event === "connected") { c.connectedAt = new Date().toISOString(); this.#set(c, "Connected"); this.#talk(c).catch((e) => this.#fail(c, e)); }
    if (event === "failed") { this.#set(c, failedStatus(info, c.events.some((e) => e.status === "Ringing")), `${info.cause} (${info.code ?? "no code"})`); this.#close(c); }
    if (event === "ended") {
      c.seconds = Math.round((Date.now() - Date.parse(c.connectedAt)) / 1000); c.endedBy = info.by === "local" ? "ai" : "retailer";
      c.outcome = c.error ? null : c.dialogue.hangup(); c.transcript = c.dialogue.lines; this.#set(c, c.error ? "Failed" : "Completed", c.error); this.#close(c);
    }
  }
  async #talk(c) {
    const d = c.dialogue, live = () => c.status === "Connected"; let wav = c.first, spokeAt = null, end = false;
    d.lines[0].at = 0;
    await new Promise((k) => setTimeout(k, 500)); // let the audio path open
    while (live()) {
      if (spokeAt) c.replyMs.push(Date.now() - spokeAt);
      await this.page.evaluate((u) => window.say(u), `${this.base}/audio/${path.basename(wav)}`);
      if (!live()) return;
      if (end) { await new Promise((k) => setTimeout(k, 600)); return void this.page.evaluate(() => window.hangup()); }
      const h = await this.page.evaluate((o) => window.listen(o), this.listenOpts);
      if (!live()) return;
      if (h.error) { // never invent what was said
        c.error = `speech recognition failed: ${h.error}`;
        await this.page.evaluate((u) => window.say(u), `${this.base}/audio/${path.basename(await this.voice.say("দুঃখিত, কারিগরি সমস্যা হয়েছে। আমরা পরে যোগাযোগ করব।"))}`);
        return void this.page.evaluate(() => window.hangup());
      }
      const n = d.lines.length, r = h.heard.length ? d.hear(h.heard) : d.silence(); spokeAt = h.speechEndedAt; end = r.end;
      for (const l of d.lines.slice(n)) l.at = Math.round((Date.now() - Date.parse(c.connectedAt)) / 1000);
      c.transcript = d.lines; this.onChange(c); wav = await this.voice.say(r.say);
    }
  }
}
