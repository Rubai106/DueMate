// What a full walk through the site reported: receipts nobody could see, codes
// refused as pasted, thin forms, no way to paste rows.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
import { readReceiptCode } from "../lib/receipt-code.ts";
import { detectColumnMap, parseCsvText, parsePastedRows, sheetRowsToDraftRows } from "../lib/importRows.ts";

register("./auth-hooks.mjs", import.meta.url);
process.env.RECEIPT_HMAC_SECRET = "test-only-receipt-secret-reported-points";
const { schema, db } = await setupTestSchema("reported_points");
after(() => teardownTestSchema(schema, db));
const pool = db.getPool();
const { hashPassword } = await import("../lib/auth.ts");
const login = await import("../app/api/auth/login/route.ts"), shops = await import("../app/api/shops/route.ts"), invoices = await import("../app/api/invoices/route.ts");
const cash = await import("../app/api/payments/cash/route.ts"), confirmCash = await import("../app/api/payments/cash/confirm/route.ts"), verify = await import("../app/api/receipts/verify/route.ts");
const details = await import("../app/api/shops/[id]/details/route.ts"), confirmImport = await import("../app/api/import/confirm/route.ts");
const { shopProfile, shopRecords } = await import("../lib/shop-profile.ts");
const cookieOf = (r: Response) => ((r.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.()[0] ?? r.headers.get("set-cookie") ?? "").split(";")[0];
const req = (cookie: string, body: unknown) => new Request("http://localhost/api/x", withCsrf({ method: "POST", headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify(body) }));
async function user(name: string, role: string, d: number) {
  await pool.query("INSERT INTO users(username,password_hash,role,distributor_id,password_changed_at) VALUES($1,$2,$3,$4,now())", [name, hashPassword("pw-" + name), role, d]);
  return cookieOf(await login.POST(req("", { username: name, password: "pw-" + name })));
}
const make = async (n: string) => (await pool.query("INSERT INTO distributors(name) VALUES($1) RETURNING id", [n])).rows[0].id as number;
const D = await make("Reported Traders"), D2 = await make("Other Traders");
const owner = await user("rp-owner", "admin", D), staff = await user("rp-staff", "staff", D);
const route = (await pool.query("INSERT INTO routes(distributor_id,name) VALUES($1,'Bazar road') RETURNING id", [D])).rows[0].id as number;
const foreign = (await pool.query("INSERT INTO routes(distributor_id,name) VALUES($1,'Not yours') RETURNING id", [D2])).rows[0].id as number;
const add = async (cookie: string, body: object) => { const r = await shops.POST(req(cookie, body)); return { status: r.status, body: await r.json() }; };

test("a receipt code is read however it is pasted, and a wrong one stays wrong", () => {
  const code = "DM-K7M2QX9P4R8T3W6Z";
  for (const t of [code, "#" + code, "dm-k7m2qx9p4r8t3w6z", "DM K7M2 QX9P 4R8T 3W6Z", "DMK7M2QX9P4R8T3W6Z", ` ${code}. `, "https://x.example/receipts/verify?code=" + code, "DM-K7M2-QX9P-4R8T-3W6Z"]) assert.equal(readReceiptCode(t), code, t);
  assert.equal(readReceiptCode("DM-1042"), "DM-1042");
  assert.equal(readReceiptCode("#DM-1042"), "DM-1042");
  assert.equal(readReceiptCode("DSP-000013"), "DSP-000013", "a dispute number is not made into a receipt code");
});

test("a new shop keeps its address and route; the route is the owner's to choose", async () => {
  const r = await add(owner, { name: "Address Store", phone: "01710000011", address: " 12  Bazar Road ", routeId: route });
  assert.equal(r.status, 201);
  const p = await shopProfile(D, r.body.id, "admin");
  assert.deepEqual([p!.shop.address, p!.shop.route], ["12 Bazar Road", "Bazar road"]);
  const n = async () => Number((await pool.query("SELECT count(*) FROM shops")).rows[0].count), before = await n();
  assert.equal((await add(staff, { name: "S1", routeId: route })).status, 403);
  assert.equal((await add(owner, { name: "S2", routeId: foreign })).status, 400);
  assert.equal((await add(owner, { name: "S3", address: "x".repeat(301) })).status, 400);
  assert.equal(await n(), before, "a refused shop is not half saved");
  const c = await details.POST(req(staff, { address: "New place" }), { params: Promise.resolve({ id: String(r.body.id) }) });
  assert.equal(c.status, 200);
  assert.deepEqual((await pool.query("SELECT old_value,new_value FROM shop_changes WHERE shop_id=$1 AND field='address'", [r.body.id])).rows, [{ old_value: "12 Bazar Road", new_value: "New place" }]);
});

test("confirmed cash gives a receipt code that checks out, and the shop's records carry it", async () => {
  const shop = (await add(owner, { name: "Receipt Store", phone: "01710000012" })).body.id as number;
  const inv = await (await invoices.POST(req(staff, { shopId: shop, number: "RP-1", amount: 5000, dueDate: "2026-12-31", note: "5 cartons of soap" }))).json();
  assert.equal((await pool.query("SELECT details->>'note' AS n FROM invoice_events WHERE invoice_id=$1 AND kind='bill note'", [inv.id])).rows[0].n, "5 cartons of soap");
  assert.equal((await cash.POST(req(staff, { invoiceId: inv.id, amount: 2000, idempotencyKey: "rp-cash-1-0000000000" }))).ok, true);
  assert.equal((await shopRecords(D, shop)).payments[0].receiptCode, null, "no receipt before the owner confirms");
  const pay = (await pool.query("SELECT id FROM payments WHERE invoice_id=$1", [inv.id])).rows[0].id as number;
  const done = await (await confirmCash.POST(req(owner, { paymentId: pay }))).json();
  assert.match(done.receiptCode, /^DM-[A-Z0-9]{16}$/);
  assert.equal((await shopRecords(D, shop)).payments[0].receiptCode, done.receiptCode);
  const v = await (await verify.GET(new Request("http://localhost/api/receipts/verify?code=" + done.receiptCode))).json();
  assert.deepEqual([v.valid, v.kind, v.amount], [true, "payment", 2000]);
});

test("rows pasted from a sheet, or as CSV, become the same rows", () => {
  const rows = (a: string[][]) => sheetRowsToDraftRows(a, detectColumnMap(a)).map((r) => [r.shopName, r.number, r.amount, r.dueDate]);
  const want = [["Rahim Store, Savar", "A-1", 6000, "2026-12-31"], ["Jamal Store", "A-2", 2500, "2026-12-31"]];
  assert.deepEqual(rows(parsePastedRows("Rahim Store, Savar\tA-1\t6,000\t31/12/2026\r\nJamal Store\tA-2\t2500\t2026-12-31\r\n")), want);
  assert.deepEqual(rows(parsePastedRows('"Rahim Store, Savar",A-1,"6,000",31/12/2026\nJamal Store,A-2,2500,2026-12-31')), want);
});

test("pasted rows keep the mobile number and a quote mark inside a name", () => {
  const read = (t: string) => { const a = parsePastedRows(t); return sheetRowsToDraftRows(a, detectColumnMap(a)).map((r) => [r.shopName, r.number, r.phone ?? null]); };
  assert.deepEqual(read("Rahim Store\tB-1\t6000\t2026-12-31\t01712345678"), [["Rahim Store", "B-1", "01712345678"]]);
  assert.deepEqual(read('Pipe 6" Store\tB-2\t6000\t2026-12-31\nRod 4" Store\tB-3\t700\t2026-12-31'), [['Pipe 6" Store', "B-2", null], ['Rod 4" Store', "B-3", null]]);
  assert.deepEqual(parsePastedRows('"Two\nlines"\tB-4\t\t5'), [["Two\nlines", "B-4", "", "5"]], "an empty cell keeps its place");
});

test("a shop name in a CSV stays as written, even beside a shop with a similar name", async () => {
  await add(owner, { name: "Jamal Traders", phone: "01710000013" });
  const a = parseCsvText("shop_name,invoice_number,amount_bdt,due_date\nJamal Store,RP-CSV,2500,2026-12-31\n"), row = sheetRowsToDraftRows(a, detectColumnMap(a))[0];
  const r = await confirmImport.POST(req(staff, { rows: [{ shopName: row.shopName, number: row.number, amount: row.amount, dueDate: row.dueDate }], sourceKind: "csv", sourceName: "x.csv" }));
  assert.equal(r.status, 200);
  assert.equal((await pool.query("SELECT s.name FROM invoices i JOIN shops s ON s.id=i.shop_id WHERE i.number='RP-CSV'")).rows[0].name, "Jamal Store");
});
