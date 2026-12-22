// Local control page: schedule a call, watch it live, see the outcome.
// Listens on this PC only.
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import { randomBytes } from "node:crypto";
import { RUN, ROOT } from "./paths.mjs"; import { Engine } from "./engine.mjs";
export const loadEnv = () => Object.fromEntries(fs.readFileSync(path.join(RUN, "asterisk.env"), "utf8").trim().split("\n").map((l) => l.split("=")));
export const dhakaToday = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(d);
/** Invented data only. */
export const sampleBill = () => ({ distributor: "করিম ট্রেডার্স", shop: "রহিম স্টোর", number: "এক হাজার বিয়াল্লিশ", balance: 15000, today: dhakaToday(), latestDate: dhakaToday(new Date(Date.now() + 21 * 864e5)) });
export async function startLab({ port = 4010, listen } = {}) {
  const base = `http://127.0.0.1:${port}`, token = randomBytes(16).toString("hex"), engine = new Engine({ base, env: loadEnv(), listen });
  const send = (r, code, type, body) => { r.writeHead(code, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff" }); r.end(body); };
  const server = http.createServer(async (q, r) => {
    try {
      const u = new URL(q.url, base);
      if (q.headers.host !== `127.0.0.1:${port}`) return send(r, 403, "text/plain", "local only");
      if (q.method === "GET" && u.pathname === "/") return send(r, 200, "text/html; charset=utf-8", fs.readFileSync(path.join(ROOT, "src", "control.html"), "utf8").replace("__TOKEN__", token));
      if (q.method === "GET" && u.pathname === "/agent") return send(r, 200, "text/html; charset=utf-8", fs.readFileSync(path.join(ROOT, "src", "agent.html")));
      if (q.method === "GET" && u.pathname === "/jssip.js") return send(r, 200, "text/javascript; charset=utf-8", fs.readFileSync(path.join(RUN, "jssip.js")));
      const a = /^\/audio\/([a-f0-9]{20}\.wav)$/.exec(u.pathname);
      if (q.method === "GET" && a) return send(r, 200, "audio/wav", fs.readFileSync(path.join(RUN, "audio", a[1])));
      if (q.method === "GET" && u.pathname === "/calls") return send(r, 200, "application/json", JSON.stringify([...engine.calls.values()].map((c) => engine.view(c)).reverse()));
      if (q.method === "POST") {
        if (q.headers["x-lab-token"] !== token) return send(r, 403, "text/plain", "bad token");
        let b = ""; for await (const d of q) { b += d; if (b.length > 2000) return send(r, 413, "text/plain", "too large"); }
        const body = JSON.parse(b || "{}");
        if (u.pathname === "/schedule") {
          const wait = Number(body.inSeconds); if (!(wait >= 0 && wait <= 86400) || typeof body.key !== "string") return send(r, 400, "text/plain", "bad time");
          return send(r, 200, "application/json", JSON.stringify(engine.view(engine.schedule({ key: body.key, at: Date.now() + wait * 1000, bill: sampleBill() }))));
        }
        if (u.pathname === "/cancel") return send(r, 200, "application/json", JSON.stringify({ ok: engine.cancel(body.id) }));
      }
      send(r, 404, "text/plain", "not found");
    } catch (e) { send(r, 500, "text/plain", String(e.message)); }
  });
  await new Promise((k, no) => { server.once("error", no); server.listen(port, "127.0.0.1", k); });
  await engine.start();
  return { engine, base, token, stop: async () => { await engine.stop(); server.close(); } };
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const lab = await startLab(); console.log(`Open ${lab.base}`);
  process.on("SIGINT", async () => { await lab.stop(); process.exit(0); });
}
