import fs from "node:fs"; import path from "node:path"; import readline from "node:readline"; import { spawn } from "node:child_process"; import { createHash } from "node:crypto"; import { RUN } from "./paths.mjs";
/** Text -> WAV file, one at a time, cached by content. */
export class Voice {
  #queue = Promise.resolve(); #lines; #child;
  async start() {
    fs.mkdirSync(path.join(RUN, "audio"), { recursive: true });
    this.#child = spawn(path.join(RUN, "venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python"), [path.join(import.meta.dirname, "tts.py"), path.join(RUN, "voice", "bn_BD-google-medium.onnx")], { env: { ...process.env, PYTHONUTF8: "1" }, stdio: ["pipe", "pipe", "ignore"] });
    this.#lines = readline.createInterface({ input: this.#child.stdout })[Symbol.asyncIterator]();
    if ((await this.#read()) !== "ready") throw new Error("the Bangla voice did not start");
  }
  async #read() {
    let t; const late = new Promise((_, no) => { t = setTimeout(() => no(new Error("the Bangla voice timed out")), 30000); });
    try { const r = await Promise.race([this.#lines.next(), late]); if (r.done) throw new Error("the Bangla voice stopped"); return r.value; } finally { clearTimeout(t); }
  }
  say(text, speaker = 1, slow = 1.1) {
    const out = path.join(RUN, "audio", createHash("sha256").update(JSON.stringify([text, speaker, slow])).digest("hex").slice(0, 20) + ".wav");
    const job = this.#queue.then(async () => {
      if (fs.existsSync(out)) return out;
      const tmp = out + ".part"; this.#child.stdin.write(JSON.stringify({ text, speaker, slow, out: tmp }) + "\n");
      const r = await this.#read(); if (r !== "ok") throw new Error("Bangla voice: " + r); fs.renameSync(tmp, out); return out;
    });
    this.#queue = job.catch(() => {}); return job;
  }
  stop() { this.#child?.kill(); }
}
