// The control page in a real browser: schedule, see the status, no duplicates, no outside access.
import assert from "node:assert/strict"; import http from "node:http"; import { chromium } from "playwright-core"; import { startLab } from "../src/server.mjs";
const lab = await startLab({ port: 4013 }), b = await chromium.launch({ channel: "chrome", headless: true }), p = await b.newPage({ viewport: { width: 360, height: 740 } }), errors = [];
p.on("pageerror", (e) => errors.push(e.message)); await p.goto(lab.base);
await p.selectOption("#when", "300"); await p.click("#go"); await p.getByText("Scheduled. You can leave this page.").waitFor();
await p.locator("section .out", { hasText: "Scheduled" }).waitFor(); await p.getByRole("button", { name: "Cancel" }).click(); await p.locator("section .out", { hasText: "Cancelled" }).waitFor();
assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "sideways scroll at 360 px");
const post = (body, token = lab.token) => fetch(lab.base + "/schedule", { method: "POST", headers: { "x-lab-token": token }, body: JSON.stringify(body) });
const [x, y] = await Promise.all([post({ key: "same", inSeconds: 300 }), post({ key: "same", inSeconds: 300 })]); assert.equal((await x.json()).id, (await y.json()).id);
assert.equal((await post({ key: "k", inSeconds: 0 }, "wrong")).status, 403); assert.equal((await post({ key: "k", inSeconds: -5 })).status, 400);
assert.equal(await new Promise((k) => http.get({ host: "127.0.0.1", port: 4013, path: "/", headers: { host: "evil.example" } }, (r) => k(r.statusCode))), 403);
assert.deepEqual(errors, []); await b.close(); await lab.stop(); console.log("PASS control page"); process.exit(0);
