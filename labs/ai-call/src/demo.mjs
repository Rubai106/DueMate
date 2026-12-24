// One command for a live demonstration: starts everything on this PC against
// a private sample database, checks each part for real, and says READY or
// what is wrong. Ctrl+C stops what it started.
//   npm run demo                 fresh sample shops every time
//   npm run demo -- --keep       keep the shops and calls from last time
//   npm run live                 no local copy: this PC places the calls planned
//                                on the live website (sample workspace only)
//   npm run demo -- --any-hour   allow calls outside contact hours (sample data only)
import fs from "node:fs"; import path from "node:path"; import net from "node:net"; import { randomBytes, scryptSync } from "node:crypto"; import { spawn, spawnSync, exec } from "node:child_process"; import { createRequire } from "node:module"; import { pathToFileURL } from "node:url";
import { ROOT, RUN } from "./paths.mjs"; import { lanAddress } from "./address.mjs";
const REPO = path.resolve(ROOT, "../.."), WIN = process.platform === "win32", PORT = 3480, LIVE = process.argv.includes("--live"), BASE = LIVE ? (process.env.DUEMATE_URL || "https://duemate-5gbr.onrender.com").replace(/\/+$/, "") : `http://127.0.0.1:${PORT}`;
// Always this private database. DATABASE_URL and .env are never used here.
const DB = "postgres://demo:demo@127.0.0.1:55433/duemate_ai_demo";
const args = new Set(process.argv.slice(2)), pause = (ms) => new Promise((k) => setTimeout(k, ms));
for (const a of args) if (!["--keep", "--any-hour", "--no-browser", "--live"].includes(a)) { console.error(`Unknown option ${a}`); process.exit(1); }
const say = (ok, what, more = "") => console.log(`${ok ? "  OK   " : "  STOP "}${what}${more ? "  " + more : ""}`);
const PROFILE = LIVE ? [] : ["--profile", "demo"];
class Stop extends Error {}
const closers = []; let closing = false;
async function close(code) { if (closing) return; closing = true; console.log("\nStopping…"); for (const f of closers.reverse()) await Promise.race([Promise.resolve().then(f).catch(() => {}), pause(15000)]); process.exit(code); }
const run = (cmd, a, o = {}) => spawnSync(cmd, a, { encoding: "utf8", windowsHide: true, ...o });

// --- The parts -----------------------------------------------------------------
async function docker() {
  const up = () => run("docker", ["info"], { stdio: "ignore", timeout: 15000 }).status === 0;
  if (up()) return;
  if (run("docker", ["--version"], { stdio: "ignore" }).error) throw new Stop("Docker Desktop is not installed.");
  const exe = [process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs/DockerDesktop/Docker Desktop.exe"), process.env.ProgramFiles && path.join(process.env.ProgramFiles, "Docker/Docker/Docker Desktop.exe")].find((p) => p && fs.existsSync(p));
  if (!exe) throw new Stop("Docker is not running. Start Docker, then run this again.");
  console.log("       Starting Docker Desktop (up to two minutes)…"); spawn(exe, [], { detached: true, stdio: "ignore" }).unref();
  for (let k = 0; k < 60; k++) { await pause(2000); if (up()) return; }
  throw new Stop("Docker did not start within two minutes. Open Docker Desktop and look at its message.");
}
/** Newest change in anything the build is made of. */
function newest(dir) { let t = 0; for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) t = Math.max(t, newest(p)); else t = Math.max(t, fs.statSync(p).mtimeMs); } return t; }
function appEnv() {
  // Next.js reads .env files by itself. Every name in them is set to empty
  // here, so nobody's real database, key or payment account can be used.
  const env = { ...process.env };
  for (const f of [".env", ".env.local", ".env.production", ".env.production.local"]) { const p = path.join(REPO, f); if (fs.existsSync(p)) for (const l of fs.readFileSync(p, "utf8").split(/\r?\n/)) { const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)(?:\s*=|:\s)/.exec(l); if (m) env[m[1]] = ""; } }
  for (const k of Object.keys(env)) if (/^(GROQ|TWILIO|BKASH|DUEMATE|AUTO_CALL|MEDIA|AI_CALL|CALL_HOURS|NEXT_PUBLIC|PG|DATABASE|R2|S3|SMTP)/.test(k)) env[k] = "";
  for (const k of ["GROQ_API_KEY", "GROQ_API_BASE", "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_PHONE_NUMBER", "BKASH_USERNAME", "BKASH_PASSWORD", "BKASH_APP_KEY", "BKASH_APP_SECRET", "BKASH_BASE_URL", "BKASH_CALLBACK_URL", "MEDIA_STREAM_URL", "DUEMATE_ALLOW_REAL_DISPATCH", "NEXT_PUBLIC_APP_URL"]) env[k] = "";
  const s = JSON.parse(fs.readFileSync(path.join(RUN, "demo.json"), "utf8"));
  Object.assign(env, { NODE_ENV: "production", DATABASE_URL: DB, DUEMATE_DEMO_DATASET: "true", RETAILER_LINK_SECRET: s.link, RECEIPT_HMAC_SECRET: s.receipt, DUEMATE_PARTNER_SECRET_KEY: s.partner, AI_CALL_STATION_SECRET: s.station, DUEMATE_TRUSTED_PROXY_HOPS: "0" });
  [env.CALL_HOURS_START, env.CALL_HOURS_END] = args.has("--any-hour") ? ["00:00", "00:00"] : ["09:00", "20:00"];
  return { env, s };
}
const SHOPS = ["রহিম স্টোর", "সালাম স্টোর", "জামাল ট্রেডার্স", "কামাল স্টোর", "বেলাল স্টোর", "হাসান জেনারেল স্টোর"];
async function sampleData(pg, password) {
  const db = new pg.Client({ connectionString: DB }); await db.connect();
  try {
    if ((await db.query("SELECT 1 FROM users WHERE username='demo-owner'")).rowCount) { await db.query("UPDATE users SET password_hash=$1 WHERE username='demo-owner'", [hash(password)]); return; }
    await db.query("BEGIN"); await db.query("UPDATE dataset_settings SET disposable=true");
    const d = (await db.query("INSERT INTO distributors(name,status,approved_at) VALUES('করিম ট্রেডার্স','approved',now()) RETURNING id")).rows[0].id;
    await db.query("INSERT INTO users(username,password_hash,role,distributor_id,password_changed_at) VALUES('demo-owner',$1,'admin',$2,now())", [hash(password), d]);
    for (const [i, name] of SHOPS.entries()) {
      const s = (await db.query("INSERT INTO shops(name,phone,weekly_cap,distributor_id) VALUES($1,$2,900000,$3) RETURNING id", [name, `0170000000${i + 1}`, d])).rows[0].id;
      await db.query("INSERT INTO shop_permissions(shop_id,calls_allowed,channel,scope,consent_version,consent_granted_at,captured_by,captured_at) VALUES($1,true,'seed-demo','ai-calls','demo-1',now(),'seed',now())", [s]);
      await db.query("INSERT INTO invoices(shop_id,distributor_id,number,amount,due_date) VALUES($1,$2,$3,$4,current_date-$5::int)", [s, d, `INV-${1042 + i}`, [15000, 22000, 8500, 12000, 30000, 18000][i], 6 + i * 3]);
    }
    await db.query("COMMIT");
  } finally { await db.end(); }
}
/** Shops with an open bill and nothing from an earlier demonstration in the way. */
async function shopsLeft(pg) {
  const db = new pg.Client({ connectionString: DB }); await db.connect();
  try { return (await db.query(`SELECT count(*)::int AS n FROM invoices i JOIN shop_permissions p ON p.shop_id=i.shop_id AND p.calls_allowed WHERE i.status='OPEN'
    AND NOT EXISTS (SELECT 1 FROM ai_calls a WHERE a.shop_id=i.shop_id) AND NOT EXISTS (SELECT 1 FROM promises x WHERE x.invoice_id=i.id)`)).rows[0].n; } finally { await db.end(); }
}
const hash = (p) => { const s = randomBytes(16); return s.toString("hex") + ":" + scryptSync(p, s, 64).toString("hex"); };
const free = (port) => new Promise((k) => { const s = net.createServer(); s.once("error", () => k(false)); s.listen(port, "127.0.0.1", () => s.close(() => k(true))); });

/** The live website: only a shared key is needed. It is kept in .runtime and never printed. */
async function liveSite() {
  const file = path.join(RUN, "live-key.txt");
  if (!fs.existsSync(file)) fs.writeFileSync(file, randomBytes(30).toString("base64url"));
  const secret = fs.readFileSync(file, "utf8").trim(), waits = { action: "claim", waits: "caller" };
  console.log("       Waking the website (up to a minute)…");
  let status = 0;
  for (let k = 0; k < 20 && ![200, 401, 403, 404].includes(status); k++) {
    status = await fetch(BASE + "/api/ai-calls/station", { method: "POST", headers: { "content-type": "application/json", "x-ai-call-secret": secret }, body: JSON.stringify(waits), signal: globalThis.AbortSignal.timeout(60000) }).then((r) => r.status, () => 0);
    if (!status || status >= 500) await pause(3000);
  }
  if (status !== 200) throw new Stop(status ? `The website does not accept this PC's key. In the hosting settings, set AI_CALL_STATION_SECRET to the text in\n       ${file}\n       save, wait for the deploy to finish, then run this again.` : "The website does not answer. Check the internet connection.");
  say(true, "Live website", BASE);
  return { station: secret };
}
/** A private copy with sample shops on this PC. Returns its secrets. */
async function localCopy() {
  // Secrets for this PC only.
  const file = path.join(RUN, "demo.json"), hex = () => randomBytes(32).toString("hex"); if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify({ link: hex(), receipt: hex(), partner: hex(), station: hex(), password: randomBytes(5).toString("hex") }));
  const { env, s } = appEnv(), pg = createRequire(path.join(REPO, "package.json"))("pg");
  if (!args.has("--keep")) { const db = new pg.Client({ connectionString: DB }); await db.connect(); await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public"); await db.end(); }
  const log = console.log; console.log = () => {}; try { await (await import(pathToFileURL(path.join(REPO, "scripts/migrate.mjs")).href)).runMigrations({ databaseUrl: DB }); } finally { console.log = log; }
  await sampleData(pg, s.password);
  if (args.has("--keep") && !(await shopsLeft(pg))) console.log('       Every sample shop was already called. You can show those results, but DueMate may refuse new calls.\n       Starting without --keep gives fresh shops and deletes these calls.');
  say(true, args.has("--keep") ? "Sample shops (kept)" : `${SHOPS.length} fresh sample shops`);
  // Our own mark, written only after a whole build made for this demonstration.
  // Any other build of DueMate removes it.
  const id = path.join(REPO, ".next/demo-build.json"), started = Date.now(), src = Math.max(...["app", "lib", "public"].map((d) => newest(path.join(REPO, d))), ...["middleware.ts", "next.config.mjs", "package-lock.json", "instrumentation.ts"].map((f) => fs.statSync(path.join(REPO, f)).mtimeMs));
  const next = path.join(REPO, "node_modules/next/dist/bin/next");
  if (!fs.existsSync(id) || JSON.parse(fs.readFileSync(id, "utf8")).started < src) { console.log("       Building DueMate (one or two minutes, only after a change)…"); const b = run(process.execPath, [next, "build"], { cwd: REPO, env, timeout: 600000 }); if (b.status !== 0) throw new Stop("DueMate did not build:\n" + (b.stdout + b.stderr).slice(-1500)); fs.writeFileSync(id, JSON.stringify({ started })); console.log('       To run DueMate normally from this folder later, run "npm run build" first.'); }
  const out = fs.openSync(path.join(RUN, "demo-app.log"), "w"), app = spawn(process.execPath, [path.join(ROOT, "src/run-app.mjs"), next, "start", "-H", "127.0.0.1", "-p", String(PORT)], { cwd: REPO, env, stdio: ["pipe", out, out], windowsHide: true, detached: true }); // detached: Ctrl+C must reach DueMate last
  closers.push(() => { app.stdin.end(); app.kill(); }); app.on("exit", () => { if (!closing) { console.log("  STOP DueMate stopped. See .runtime/demo-app.log"); close(1); } });
  let up = false; for (let k = 0; k < 60 && !up; k++) { await pause(500); up = await fetch(BASE + "/api/health/ready").then((r) => r.ok, () => false); } if (!up) throw new Stop("DueMate did not start. See .runtime/demo-app.log");
  say(true, "DueMate");
  return s;
}

async function main() {
  console.log("DueMate AI call: getting ready\n");
  if (Number(process.versions.node.split(".")[0]) < 22) throw new Stop("Node.js 22 or newer is needed.");
  if (!LIVE && !fs.existsSync(path.join(REPO, "node_modules", "next"))) throw new Stop(`Run "npm ci" once in ${REPO}`);
  if (!fs.existsSync(path.join(ROOT, "node_modules", "jssip"))) throw new Stop(`Run "npm install" once in ${ROOT}`);
  for (const p of LIVE ? [4012] : [PORT, 4012]) if (!(await free(p))) throw new Stop(`Port ${p} is already used. Another copy is probably running: close it first.`);
  // Address, passwords and voice. Also notices when the PC's address changed.
  const envFile = path.join(RUN, "asterisk.env"), ip = () => (fs.existsSync(envFile) ? /LAN_IP=(.*)/.exec(fs.readFileSync(envFile, "utf8"))?.[1] : null), before = ip();
  const set = run(process.execPath, [path.join(ROOT, "src/setup.mjs")]); if (set.status !== 0) throw new Stop("Setup failed: " + (set.stderr || "").split("\n").find((l) => /Error/.test(l)));
  say(true, "Voice and settings");
  const moved = before && before !== ip();
  await docker(); say(true, "Docker");
  closers.push(() => { run("docker", ["compose", ...PROFILE, "stop", "-t", "5"], { cwd: ROOT, stdio: "ignore" }); });
  const compose = (build) => run("docker", ["compose", ...PROFILE, "up", "-d", build, "--wait", "--wait-timeout", "90"], { cwd: ROOT, timeout: 600000 });
  let c = compose("--build");
  if (c.status !== 0 && /failed to resolve|failed to do request|toomanyrequests|failed to fetch|no such host/i.test(c.stderr || "")) { console.log("       Docker's download site did not answer. Using the copy already on this PC."); c = compose("--no-build"); }
  if (c.status !== 0) throw new Stop("The calling server or database did not start: " + (c.stderr || c.error?.message || "").trim().split("\n").at(-1));
  say(true, LIVE ? "Calling server" : "Calling server and sample database");
  const s = LIVE ? await liveSite() : await localCopy();
  // The calling computer itself, checked by letting it listen to its own voice.
  const { startLab } = await import("./server.mjs"), { startStation, plainError, STATE_TEXT } = await import("./station.mjs");
  const lab = await startLab({ port: 4012 }).catch((e) => { throw new Stop(plainError(e)); }); closers.push(() => lab.stop());
  const heard = await lab.engine.selfTest(); if (!heard.ok) throw new Stop("Speech recognition does not work: " + heard.why); say(true, "Bangla voice and speech recognition", `heard “${heard.text}”`);
  const hours = () => { const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", hour: "2-digit", hourCycle: "h23" }).format(new Date())); return LIVE || args.has("--any-hour") || (h >= 9 && h < 20); };
  console.log(`\n  Open      ${BASE}\n${LIVE ? "" : `  Sign in   demo-owner\n  Password  ${s.password}\n`}\n  Keep this window open. Ctrl+C stops everything.`);
  if (moved) console.log(`\n  THE ADDRESS OF THIS PC CHANGED. In Linphone, set the domain to ${ip()}`);
  let last = "phone", away = null;
  // A new network in the middle: the sound would go to the old address.
  const ready = lab.engine.ready.bind(lab.engine), first = ip();
  lab.engine.ready = async (t) => { const now = await lanAddress(); away = now && now !== first ? now : null; return away ? "caller" : ready(t); };
  const show = (state) => { last = state; if (state === "caller" && away) return console.log(`\n  NOT READY: this PC moved to another network. Press Ctrl+C, run npm run ${LIVE ? "live" : "demo"} again, and set the domain in Linphone to ${away}\n`); console.log("\n  " + (state === "ready" && !hours() ? 'NOT READY: it is outside contact hours (09:00 to 20:00), so DueMate refuses calls.\n  For a demonstration with sample data: npm run demo -- --any-hour' : STATE_TEXT[state]) + (state === "ready" && hours() ? " Follow up a shop and press Schedule AI call." : state === "phone" ? `\n  Domain ${ip()}, username phone, transport TCP. If a VPN is on, turn it off and start again.` : "") + "\n"); };
  const station = startStation({ url: BASE, secret: s.station, target: "phone", engine: lab.engine, log: (m) => console.log(`       ${new Date().toLocaleTimeString("en-GB")}  ${m}`), onState: show });
  closers.push(() => station.stop());
  let wasOpen = hours(); setInterval(() => { if (hours() !== wasOpen) { wasOpen = !wasOpen; if (last === "ready") show(last); } }, 30000).unref();
  if (!args.has("--no-browser")) exec(WIN ? `start "" "${BASE}/login"` : `xdg-open ${BASE}/login`);
}
for (const e of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"]) process.on(e, () => close(0));
main().catch((e) => { say(false, e instanceof Stop ? e.message : String(e?.stack ?? e)); close(1); });
