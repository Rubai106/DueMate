// DNS-rebinding address pinning (v0.23.6 cleanup): the hostname is
// resolved once, every answer validated, and the connection made
// only to a validated address via a lookup override — no second
// resolution exists for a hostile DNS server to answer differently.
// SNI/Host keep the original hostname. No live external calls: the
// integration test uses a loopback HTTP server and a fake resolver.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { createServer } from "node:http";
register("./auth-hooks.mjs", import.meta.url);
const sender = await import("../lib/webhook-sender.ts");

test("pinning: public answers validated and returned for pinning", async () => {
  const r = await sender.resolvePinnedAddresses("https://partner.example/hook",
    async () => [{ address: "93.184.216.34", family: 4 }]);
  assert.deepEqual(r, { addresses: [{ address: "93.184.216.34", family: 4 }] });
});

test("pinning: any private answer refuses the send (rebinding mix)", async () => {
  const r = await sender.resolvePinnedAddresses("https://partner.example/hook",
    async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "169.254.169.254", family: 4 },
    ]);
  assert.match("error" in r ? r.error : "", /private/);
});

test("pinning: resolution failure fails closed", async () => {
  const r = await sender.resolvePinnedAddresses("https://partner.example/hook",
    async () => { throw new Error("NXDOMAIN"); });
  assert.match("error" in r ? r.error : "", /could not be resolved/);
});

test("pinning: IP literals pin to themselves without DNS", async () => {
  let called = false;
  const r = await sender.resolvePinnedAddresses("https://93.184.216.34/hook",
    async () => { called = true; return []; });
  assert.equal(called, false);
  assert.deepEqual(r, { addresses: [{ address: "93.184.216.34", family: 4 }] });
});

test("pinning: connection goes to the pinned address, Host keeps hostname", async () => {
  let seenHost = ""; let seenBody = "";
  const server = createServer((req, res) => {
    seenHost = req.headers.host ?? "";
    req.on("data", (c) => { seenBody += c; });
    req.on("end", () => { res.writeHead(204); res.end(); });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const port = (server.address() as any).port;
    // The lookup override returns the validated address; the
    // hostname is never re-resolved by the connection.
    const res = await sender.pinnedWebhookPost(
      `http://localhost:${port}/hook`,
      { headers: { "Content-Type": "application/json" }, body: "{\"ok\":true}", timeoutMs: 5000 },
      [{ address: "127.0.0.1", family: 4 }]);
    assert.equal(res.status, 204);
    assert.equal(seenHost, `localhost:${port}`);
    assert.equal(seenBody, "{\"ok\":true}");
  } finally {
    server.close();
  }
});

test("pinning: redirects are returned, never followed", async () => {
  const server = createServer((_req, res) => {
    res.writeHead(302, { Location: "http://127.0.0.1:9/internal" }); res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const port = (server.address() as any).port;
    const res = await sender.pinnedWebhookPost(
      `http://localhost:${port}/hook`,
      { headers: {}, body: "{}", timeoutMs: 5000 },
      [{ address: "127.0.0.1", family: 4 }]);
    assert.equal(res.status, 302);
  } finally {
    server.close();
  }
});
