// bKash client (v0.10.0): configuration flags and clean error handling.
// The grant/create calls are tested against a local stub server via the
// BKASH_BASE_URL test override — no real bKash call is ever made.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";

const bkash = await import("../lib/bkash.ts");

let servers: Server[] = [];
after(async () => {
  for (const s of servers) s.close();
  servers = [];
  delete process.env.BKASH_BASE_URL;
  delete process.env.BKASH_USERNAME;
  delete process.env.BKASH_PASSWORD;
  delete process.env.BKASH_APP_KEY;
  delete process.env.BKASH_APP_SECRET;
  delete process.env.BKASH_SANDBOX;
});

function stubServer(handler: (body: Record<string, unknown>) => { status: number; json: Record<string, unknown> }): Promise<string> {
  return new Promise((resolve) => {
    const srv = createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        let body: Record<string, unknown> = {};
        try {
          body = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          body = {};
        }
        const out = handler(body);
        res.writeHead(out.status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(out.json));
      });
    });
    srv.listen(0, "127.0.0.1", () => {
      servers.push(srv);
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolve(`http://127.0.0.1:${port}`);
    });
  });
}

test("bkashConfigured: public sandbox defaults in sandbox, env required live", () => {
  delete process.env.BKASH_USERNAME;
  delete process.env.BKASH_PASSWORD;
  delete process.env.BKASH_APP_KEY;
  delete process.env.BKASH_APP_SECRET;
  delete process.env.BKASH_SANDBOX;
  assert.equal(bkash.bkashConfigured(), true, "sandbox defaults");
  process.env.BKASH_SANDBOX = "false";
  assert.equal(bkash.bkashConfigured(), false, "live needs env");
  process.env.BKASH_USERNAME = "u";
  process.env.BKASH_PASSWORD = "p";
  process.env.BKASH_APP_KEY = "k";
  assert.equal(bkash.bkashConfigured(), false, "three of four is not configured");
  process.env.BKASH_APP_SECRET = "s";
  assert.equal(bkash.bkashConfigured(), true);
  delete process.env.BKASH_SANDBOX;
});

test("bkashSandbox defaults to true and flips only on exactly 'false'", () => {
  delete process.env.BKASH_SANDBOX;
  assert.equal(bkash.bkashSandbox(), true);
  process.env.BKASH_SANDBOX = "false";
  assert.equal(bkash.bkashSandbox(), false);
  assert.match(bkash.bkashBaseUrl(), /tokenized\.pay\.bka\.sh/);
  process.env.BKASH_SANDBOX = "true";
  assert.equal(bkash.bkashSandbox(), true);
  assert.match(bkash.bkashBaseUrl(), /tokenized\.sandbox\.bka\.sh/);
  delete process.env.BKASH_SANDBOX;
});

test("grantToken throws a clean error and never leaks the response body", async () => {
  const base = await stubServer(() => ({
    status: 401,
    json: { errorCode: "2001", errorMessage: "Invalid credentials", id_token: "SECRET_TOKEN_VALUE" },
  }));
  process.env.BKASH_BASE_URL = base;
  process.env.BKASH_USERNAME = "u";
  process.env.BKASH_PASSWORD = "p";
  process.env.BKASH_APP_KEY = "k";
  process.env.BKASH_APP_SECRET = "s";
  await assert.rejects(bkash.grantToken(), (e: Error) => {
    assert.match(e.message, /Invalid credentials/);
    assert.doesNotMatch(e.message, /SECRET_TOKEN_VALUE/);
    return true;
  });
});

test("createPayment returns paymentID and bkashURL from a stubbed grant + create", async () => {
  const base = await stubServer((body) => {
    if (body.app_key) return { status: 200, json: { id_token: "stub-id-token", token_type: "Bearer", expires_in: 3600 } };
    return {
      status: 200,
      json: { paymentID: "TR001123456789", bkashURL: "https://sandbox.bka.sh/checkout/TR001123456789", statusCode: "0000", statusMessage: "Successful" },
    };
  });
  process.env.BKASH_BASE_URL = base;
  const token = await bkash.grantToken();
  assert.equal(token, "stub-id-token");
  const created = await bkash.createPayment(token, {
    amount: 20000,
    merchantInvoiceNumber: "INV-225",
    callbackURL: "http://localhost:3000/api/payments/bkash/callback",
    payerReference: "INV-225",
  });
  assert.equal(created.paymentID, "TR001123456789");
  assert.match(created.bkashURL, /sandbox\.bka\.sh/);
});

test("execute + query round-trip returns the stubbed status payload", async () => {
  const base = await stubServer((body) => {
    if (body.app_key) return { status: 200, json: { id_token: "stub-id-token" } };
    if ("paymentID" in body && body.paymentID === "TR001123456789") {
      return { status: 200, json: { paymentID: "TR001123456789", trxID: "TRX9TEST123", transactionStatus: "Completed", amount: "20000", currency: "BDT" } };
    }
    return { status: 400, json: { errorMessage: "not found" } };
  });
  process.env.BKASH_BASE_URL = base;
  const token = await bkash.grantToken();
  const executed = await bkash.executePayment(token, "TR001123456789");
  assert.equal(executed.transactionStatus, "Completed");
  const queried = await bkash.queryPayment(token, "TR001123456789");
  assert.equal(queried.transactionStatus, "Completed");
  assert.equal(queried.amount, "20000");
  assert.equal(queried.trxID, "TRX9TEST123");
});
