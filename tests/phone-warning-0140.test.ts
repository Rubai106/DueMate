// Warn at creation for unusable shop phones (audit J-P1-14, Batch 3 item 5).
//
// POST /api/shops (and import confirm) returns a warning when the
// canonicalised phone is not ^01\d{9}$; the Ledger/queue row flags
// it ("No usable phone — calls + WhatsApp off"). Creation is never
// blocked — a shop with no phone is legitimate.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, readFileSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("phone_warning_0140");


const auth = await import("../lib/auth.ts");
const shopsRoute = await import("../app/api/shops/route.ts");
const importConfirmRoute = await import("../app/api/import/confirm/route.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
import { isUsableBDPhone, PHONE_WARNING } from "../lib/phones.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

after(() => teardownTestSchema(schema, db));

test("isUsableBDPhone: only a canonical Bangladeshi mobile counts", () => {
  assert.equal(isUsableBDPhone("01710000001"), true);
  assert.equal(isUsableBDPhone("+8801710000001"), true);
  assert.equal(isUsableBDPhone("8801710000001"), true);
  assert.equal(isUsableBDPhone("0171 000 0001"), true);
  assert.equal(isUsableBDPhone(""), false);
  assert.equal(isUsableBDPhone("12345"), false);
  assert.equal(isUsableBDPhone("0171000000"), false);
  assert.equal(isUsableBDPhone("017100000011"), false);
  assert.equal(isUsableBDPhone("0222333444"), false);
  assert.equal(isUsableBDPhone(null), false);
  assert.equal(isUsableBDPhone(undefined), false);
});

function cookieOf(res: Response): string {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0];
}

let cookie = "";
test("fixture login", async () => {
  // Fixture setup lives inside the test: a mid-file top-level await
  // fires after the first test() registers and node:test aborts the
  // file ("unsettled top-level await").
  await db.getPool().query("INSERT INTO distributors (id, name) OVERRIDING SYSTEM VALUE VALUES (1, $1) ON CONFLICT DO NOTHING", ["DueMate sample distributor"]);
  const staff = await db.createUser("staff-pw", auth.hashPassword("staffpass1"), "staff", 1);
  await db.setUserPassword(staff, auth.hashPassword("staffpass1"), new Date().toISOString());
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "staff-pw", password: "staffpass1" }),
    }))
  );
  assert.equal(res.status, 200);
  cookie = cookieOf(res);
  assert.ok(cookie);
});

function reqWithCookie(url: string, body: unknown): Request {
  const headers = new Headers({ "Content-Type": "application/json" });
  headers.set("cookie", cookie);
  return new Request(url, withCsrf( { method: "POST", headers, body: JSON.stringify(body) }));
}

test("POST /api/shops refuses a typed phone that is not a Bangladeshi mobile", async () => {
  // v0.25.4 (live E2E item 3): a wrong number typed at add-shop time
  // is refused so the typo is fixed immediately; only a BLANK phone
  // still creates with the warning (next test).
  const res = await shopsRoute.POST(reqWithCookie("http://localhost/api/shops", { name: "Bad Phone Shop", phone: "12345" }));
  assert.equal(res.status, 400);
  const data = await res.json();
  assert.match(data.error, /Bangladeshi mobile/);
  assert.ok(!(await db.listShops(1)).some((s) => s.name === "Bad Phone Shop"), "no shop created with a wrong number");
});

test("POST /api/shops passes clean on a good number, warns on no number", async () => {
  const good = await shopsRoute.POST(reqWithCookie("http://localhost/api/shops", { name: "Good Phone Shop", phone: "01710000001" }));
  assert.equal(good.status, 201);
  assert.equal((await good.json()).warning, null);
  const none = await shopsRoute.POST(reqWithCookie("http://localhost/api/shops", { name: "No Phone Shop", phone: "" }));
  assert.equal(none.status, 201);
  assert.equal((await none.json()).warning, PHONE_WARNING);
});

test("import confirm warns for each shop it creates without a phone", async () => {
  const res = await importConfirmRoute.POST(
    reqWithCookie("http://localhost/api/import/confirm", {
      rows: [{ shopName: "Imported No Phone", number: "INV-PW1", amount: 5000, dueDate: "2026-12-20" }],
    })
  );
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.created, 1);
  assert.equal(data.warnings.length, 1);
  assert.match(data.warnings[0], /Imported No Phone/);
  assert.match(data.warnings[0], /no phone/);
  // A second import for the same shop creates no new shop, so no new warning.
  const res2 = await importConfirmRoute.POST(
    reqWithCookie("http://localhost/api/import/confirm", {
      rows: [{ shopName: "Imported No Phone", number: "INV-PW2", amount: 4000, dueDate: "2026-12-20" }],
    })
  );
  assert.equal((await res2.json()).warnings.length, 0);
});

test("the Ledger and Queue rows flag an unusable phone", () => {
  // v0.25.0: Retailers, the queue and the follow-up page each flag it.
  const retailers = readFileSync(new URL("../app/dashboard/retailers/page.tsx", import.meta.url), "utf8");
  // v0.26.0: one contact status (lib/contact-status.ts) drives the flags.
  assert.match(retailers, /contactStatusForShops\(/, "the Retailers page reads the shared contact status");
  assert.match(retailers, /Invalid phone/, "the Retailers row flags an unusable phone");
  const queuePage = readFileSync(new URL("../app/dashboard/queue/page.tsx", import.meta.url), "utf8");
  assert.match(queuePage, /c\?\.phoneState === "invalid"/, "the Queue derives the flag from the stored phone (lib/contact-status.ts)");
  assert.match(queuePage, /No phone — visit/, "the Queue row shows the flag");
  const kase = readFileSync(new URL("../lib/follow-up-case.ts", import.meta.url), "utf8");
  assert.match(kase, /"Invalid phone number" : "No phone number"/, "the follow-up page names it as its own reason");
  const addForms = readFileSync(new URL("../app/AddForms.tsx", import.meta.url), "utf8");
  assert.match(addForms, /data\?\.warning/, "the add-shop form shows the server warning");
  const importPanel = readFileSync(new URL("../app/ImportPanel.tsx", import.meta.url), "utf8");
  assert.match(importPanel, /data\.warnings/, "the import panel shows the confirm warnings");
});
