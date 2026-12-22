// One-time setup: passwords, this PC's address, the free Bangla voice and the
// browser bundle of JsSIP. Everything lands in .runtime/ (never committed).
import fs from "node:fs"; import dgram from "node:dgram"; import path from "node:path"; import { randomBytes, createHash } from "node:crypto"; import { spawnSync } from "node:child_process"; import { build } from "esbuild";
import { ROOT, RUN } from "./paths.mjs";
fs.mkdirSync(path.join(RUN, "voice"), { recursive: true });
// The address this PC uses to reach the network. Nothing is sent: a UDP
// "connect" only picks the network card, so virtual cards are never chosen.
const route = () => new Promise((ok) => { const s = dgram.createSocket("udp4"); s.on("error", () => ok(null)); s.connect(9, "192.0.2.1", () => { ok(s.address().address); s.close(); }); });
const lan = process.env.LAN_IP || await route();
if (!lan) throw new Error("No local network address found. Connect to Wi-Fi, or set LAN_IP.");
const file = path.join(RUN, "asterisk.env");
const old = fs.existsSync(file) ? Object.fromEntries(fs.readFileSync(file, "utf8").trim().split("\n").map((l) => l.split("="))) : {};
const pw = (n) => [...randomBytes(n)].map((b) => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join("");
const env = { LAN_IP: lan, PHONE_PASSWORD: old.PHONE_PASSWORD ?? pw(12), AGENT_PASSWORD: old.AGENT_PASSWORD ?? pw(24), SIM_PASSWORD: old.SIM_PASSWORD ?? pw(24) };
fs.writeFileSync(file, Object.entries(env).map((e) => e.join("=")).join("\n") + "\n");
await build({ stdin: { contents: 'import * as all from "jssip"; globalThis.JsSIP = all.default ?? all;', resolveDir: ROOT }, bundle: true, minify: true, format: "iife", outfile: path.join(RUN, "jssip.js"), logLevel: "error" });
const venv = path.join(RUN, "venv"), py = path.join(venv, process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const run = (c, a) => { const r = spawnSync(c, a, { stdio: "inherit" }); if (r.status !== 0) throw new Error(`${c} ${a.join(" ")} failed`); };
if (!fs.existsSync(py)) run(process.env.PYTHON || (process.platform === "win32" ? "python" : "python3"), ["-m", "venv", venv]);
if (spawnSync(py, ["-c", "import piper"], { stdio: "ignore" }).status !== 0) run(py, ["-m", "pip", "install", "-q", "piper-tts==1.9.2"]);
const base = "https://huggingface.co/rhasspy/piper-voices/resolve/main/bn/bn_BD/google/medium/";
for (const [f, sha] of [["bn_BD-google-medium.onnx", "825dd8c2315957e0287a14b9744eca1852a688bc369ae33cf8d005b28d9e4ab1"], ["bn_BD-google-medium.onnx.json", "d33f871f293f8351498884ee61b23eba39daf92e760e997d7532d819258788fb"], ["MODEL_CARD", null]]) {
  const p = path.join(RUN, "voice", f);
  if (!fs.existsSync(p)) { console.log("downloading", f); const r = await fetch(base + f); if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`); fs.writeFileSync(p, Buffer.from(await r.arrayBuffer())); }
  if (sha && createHash("sha256").update(fs.readFileSync(p)).digest("hex") !== sha) { fs.rmSync(p); throw new Error(`${f} is not the expected file`); }
}
console.log(`Ready. In Linphone: username "phone", domain "${lan}", transport TCP. The password is in .runtime/asterisk.env (PHONE_PASSWORD).`);
