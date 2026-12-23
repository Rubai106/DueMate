// A small SIP phone for tests. It joins the calling server over the network
// exactly as Linphone does (TCP + RTP audio), then plays a retailer.
import net from "node:net"; import dgram from "node:dgram"; import { createHash, randomBytes } from "node:crypto"; import { EventEmitter } from "node:events";
const md5 = (s) => createHash("md5").update(s).digest("hex"), id = () => randomBytes(8).toString("hex");
const toUlaw = (x) => { const s = x < 0 ? 0x80 : 0; const v = Math.min(32635, Math.abs(x)) + 132; let e = 7; for (let m = 0x4000; !(v & m) && e; m >>= 1) e--; return ~(s | (e << 4) | ((v >> (e + 3)) & 15)) & 255; };
const fromUlaw = (b) => { b = ~b & 255; const v = (((b & 15) << 3) + 132) << ((b >> 4) & 7); return b & 0x80 ? 132 - v : v - 132; };
/** WAV (16-bit mono) -> 8 kHz telephone audio. */
export function telephoneAudio(wav) {
  const rate = wav.readUInt32LE(24), at = wav.indexOf("data") + 8, n = (wav.length - at) >> 1, step = rate / 8000, out = Buffer.alloc(Math.floor(n / step));
  for (let i = 0; i < out.length; i++) { let s = 0, k = 0; for (let j = Math.floor(i * step); j < Math.floor((i + 1) * step) && j < n; j++, k++) s += wav.readInt16LE(at + j * 2); out[i] = toUlaw(Math.round(s / (k || 1))); }
  return out;
}
export class SimPhone extends EventEmitter {
  constructor({ host, user, password }) { super(); Object.assign(this, { host, user, password }); this.answer = "accept"; this.buf = ""; this.cseq = 1; this.regId = id(); this.tag = id(); }
  async start() {
    this.tried = false; this.buf = "";
    this.tcp = net.connect(5060, this.host); await new Promise((k, no) => { this.tcp.once("connect", k); this.tcp.once("error", no); });
    this.tcp.on("data", (d) => this.#data(d.toString("latin1"))); this.tcp.on("error", () => {});
    this.rtp = dgram.createSocket("udp4"); await new Promise((k) => this.rtp.bind(0, k)); this.rtp.on("message", (m) => this.#audio(m));
    this.local = this.tcp.localAddress; this.contact = `<sip:${this.user}@${this.local}:${this.tcp.localPort};transport=tcp>`;
    this.#register(); await new Promise((k, no) => { this.once("registered", k); this.once("refused", (c) => no(new Error("registration refused: " + c))); setTimeout(() => no(new Error("registration timed out")), 5000); });
  }
  #send(s) { this.tcp.write(s, "latin1"); }
  #register(auth = "") {
    this.#send(`REGISTER sip:${this.host} SIP/2.0\r\nVia: SIP/2.0/TCP ${this.local}:${this.tcp.localPort};branch=z9hG4bK${id()};rport\r\nMax-Forwards: 70\r\nFrom: <sip:${this.user}@${this.host}>;tag=${this.tag}\r\nTo: <sip:${this.user}@${this.host}>\r\nCall-ID: ${this.regId}\r\nCSeq: ${this.cseq++} REGISTER\r\nContact: ${this.contact}\r\nExpires: 600\r\n${auth}Content-Length: 0\r\n\r\n`);
  }
  #data(s) {
    this.buf += s;
    for (;;) {
      const e = this.buf.indexOf("\r\n\r\n"); if (e < 0) return;
      const head = this.buf.slice(0, e), len = Number(/^content-length:\s*(\d+)/im.exec(head)?.[1] ?? 0); if (this.buf.length < e + 4 + len) return;
      const body = this.buf.slice(e + 4, e + 4 + len); this.buf = this.buf.slice(e + 4 + len); this.#message(head, body);
    }
  }
  #reply(head, code, reason, extra = "", body = "") {
    const keep = head.split("\r\n").filter((l) => /^(via|from|call-id|cseq|record-route):/i.test(l)).join("\r\n"), to = /^to:.*$/im.exec(head)[0];
    this.#send(`SIP/2.0 ${code} ${reason}\r\n${keep}\r\n${/;tag=/.test(to) || code === 100 ? to : `${to};tag=${this.tag}`}\r\nContact: ${this.contact}\r\n${extra}Content-Length: ${body.length}\r\n\r\n${body}`);
  }
  #message(head, body) {
    const first = head.split("\r\n")[0], h = (n) => new RegExp(`^${n}:\\s*(.*)$`, "im").exec(head)?.[1];
    if (first.startsWith("SIP/2.0")) {
      const code = Number(first.split(" ")[1]); if (!/REGISTER/.test(h("cseq") ?? "")) return;
      if (code === 401) {
        if (this.tried) return this.emit("refused", code); this.tried = true;
        const w = h("www-authenticate"), g = (k) => new RegExp(`${k}="?([^",]+)`).exec(w)?.[1], uri = `sip:${this.host}`, cn = id();
        const resp = md5(`${md5(`${this.user}:${g("realm")}:${this.password}`)}:${g("nonce")}:00000001:${cn}:auth:${md5(`REGISTER:${uri}`)}`);
        this.#register(`Authorization: Digest username="${this.user}", realm="${g("realm")}", nonce="${g("nonce")}", uri="${uri}", response="${resp}", algorithm=MD5, qop=auth, nc=00000001, cnonce="${cn}"${g("opaque") ? `, opaque="${g("opaque")}"` : ""}\r\n`);
      } else if (code === 200) this.emit("registered"); else if (code >= 400) this.emit("refused", code);
      return;
    }
    const m = first.split(" ")[0];
    if (m === "OPTIONS") return this.#reply(head, 200, "OK");
    if (m === "CANCEL") { this.#reply(head, 200, "OK"); if (this.invite) this.#reply(this.invite, 487, "Request Terminated"); clearTimeout(this.pick); return this.emit("missed"); }
    if (m === "BYE") { this.#reply(head, 200, "OK"); this.#stop(); return this.emit("ended"); }
    if (m !== "INVITE") return;
    this.invite = head; this.dialog = { from: h("from"), to: h("to"), call: h("call-id"), target: /<([^>]+)>/.exec(h("contact"))[1], route: head.split("\r\n").filter((l) => /^record-route:/i.test(l)).map((l) => l.replace(/^record-/i, "")).join("\r\n") };
    this.#reply(head, 100, "Trying");
    if (this.answer === "busy") return this.#reply(head, 486, "Busy Here");
    this.#reply(head, 180, "Ringing"); this.emit("ringing");
    if (this.answer === "ignore") return;
    const ip = /^c=IN IP4 (\S+)/m.exec(body)[1], port = Number(/^m=audio (\d+)/m.exec(body)[1]); this.peer = { ip, port };
    this.pick = setTimeout(() => {
      if (this.answer === "decline") return this.#reply(head, 603, "Decline");
      const sdp = `v=0\r\no=- 1 1 IN IP4 ${this.local}\r\ns=-\r\nc=IN IP4 ${this.local}\r\nt=0 0\r\nm=audio ${this.rtp.address().port} RTP/AVP 0\r\na=rtpmap:0 PCMU/8000\r\na=sendrecv\r\n`;
      this.#reply(head, 200, "OK", "Content-Type: application/sdp\r\n", sdp); this.#talk(); this.emit("answered");
    }, 800);
  }
  #talk() {
    this.queue = Buffer.alloc(0); this.loud = 0; this.lastLoud = 0; this.heardMs = 0; let seq = 0, ts = 0, n = 0; const ssrc = randomBytes(4), t0 = Date.now();
    this.clock = setInterval(() => {
      // The AI finished a sentence: it spoke, then a second of quiet. Timed by
      // the clock, because no packets arrive at all during silence.
      if (this.loud >= 400 && Date.now() - this.lastLoud >= 1000 && !this.queue.length) { this.loud = 0; this.emit("turn"); }
      for (; n * 20 < Date.now() - t0; n++) {
        const p = Buffer.alloc(172, 0xff); p[0] = 0x80; p[1] = 0; p.writeUInt16BE(seq++ & 65535, 2); p.writeUInt32BE(ts, 4); ssrc.copy(p, 8); ts += 160;
        this.queue.copy(p, 12, 0, 160); this.queue = this.queue.subarray(160); this.rtp.send(p, this.peer.port, this.peer.ip);
      }
    }, 10);
  }
  #audio(m) {
    if (!this.clock || (m[1] & 127) !== 0) return; let e = 0; for (let i = 12; i < m.length; i++) e += Math.abs(fromUlaw(m[i])); e /= m.length - 12;
    if (e > 150) { this.loud += 20; this.heardMs += 20; this.lastLoud = Date.now(); }
  }
  play(ulaw) { this.queue = Buffer.from(ulaw); }
  #stop() { clearInterval(this.clock); this.clock = null; }
  hangup() { this.#stop(); const d = this.dialog; this.#send(`BYE ${d.target} SIP/2.0\r\nVia: SIP/2.0/TCP ${this.local}:${this.tcp.localPort};branch=z9hG4bK${id()};rport\r\nMax-Forwards: 70\r\n${d.route ? d.route + "\r\n" : ""}From: ${d.to};tag=${this.tag}\r\nTo: ${d.from}\r\nCall-ID: ${d.call}\r\nCSeq: 1 BYE\r\nContent-Length: 0\r\n\r\n`); }
  stop() { this.#stop(); this.tcp?.destroy(); this.rtp?.close(); }
}
