// A khata photo from the request to the ledger. A stand-in for the AI service
// answers here; no test reaches a real provider.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { register } from "node:module";
import { withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("khata_photo");
const pool = db.getPool();
const PAGE = "ROWS|2\nBALANCE|6000|2000\nPAID|2=500\nBAKI|6000|2500\nSHOP|Rahim Store|Jamal Store\nDATE|18/12/26|19/12/26\nTOTAL|8000\nNOTE|Jamal|250 taka niye kotha ache";
let answer: { status?: number; text?: string; finish?: string; error?: string } = { text: PAGE };
const asked: string[] = [];
const ai = createServer((q, r) => { let b = ""; q.on("data", (c) => { b += c; }); q.on("end", () => {
  asked.push(b); r.writeHead(answer.status ?? 200, { "Content-Type": "application/json" });
  r.end(JSON.stringify(answer.error ? { error: { message: answer.error } } : { choices: [{ message: { content: answer.text }, finish_reason: answer.finish ?? "stop" }], usage: { prompt_tokens: 2000, completion_tokens: 200 } }));
}); });
await new Promise<void>((ok) => ai.listen(0, "127.0.0.1", ok));
process.env.GROQ_API_BASE = `http://127.0.0.1:${(ai.address() as AddressInfo).port}`;
process.env.GROQ_API_KEY = "test-only-key";
after(async () => { ai.close(); ai.closeAllConnections(); await teardownTestSchema(schema, db); });

const { hashPassword } = await import("../lib/auth.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const khataRoute = await import("../app/api/import/khata/route.ts");
const confirmRoute = await import("../app/api/import/confirm/route.ts");
const cookieOf = (res: Response) => ((res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.()[0] ?? res.headers.get("set-cookie") ?? "").split(";")[0];
const json = (url: string, cookie: string, body: unknown) => new Request(url, withCsrf({ method: "POST", headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify(body) }));
async function user(username: string, role: string, d: number) {
  await pool.query("INSERT INTO users(username,password_hash,role,distributor_id,password_changed_at) VALUES($1,$2,$3,$4,now())", [username, hashPassword("pw-" + username), role, d]);
  return cookieOf(await loginRoute.POST(json("http://localhost/api/auth/login", "", { username, password: "pw-" + username })));
}
const distributor = async (name: string) => (await pool.query("INSERT INTO distributors(name) VALUES($1) RETURNING id", [name])).rows[0].id as number;
const D = await distributor("Khata Traders"), D2 = await distributor("Other Traders");
await db.createShop("Secret Shop Name", "01710000099", 1000, D);
const staff = await user("kh-staff", "staff", D), sr = await user("kh-sr", "sr", D);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const photo = async (cookie: string, bytes: Buffer = JPG, name = "private-file-name.jpg") => {
  const form = new FormData(); form.append("photo", new File([new Uint8Array(bytes)], name));
  const res = await khataRoute.POST(new Request("http://localhost/api/import/khata", withCsrf({ method: "POST", headers: { cookie }, body: form })));
  return { status: res.status, body: await res.json() };
};
const confirm = async (cookie: string, rows: unknown[], sourceKind = "photo") => { const r = await confirmRoute.POST(json("http://localhost/api/import/confirm", cookie, { rows, sourceKind, sourceName: "Khata photo" })); return { status: r.status, body: await r.json() }; };
const countOf = async (table: string) => Number((await pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count);

test("reading a photo returns rows, saves nothing, and sends no shop list or file name", async () => {
  const before = [await countOf("invoices"), await countOf("shops"), await countOf("payments")];
  const r = await photo(staff);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.page.rows.map((x: { shop: string }) => x.shop), ["Rahim Store", "Jamal Store"]);
  assert.deepEqual([await countOf("invoices"), await countOf("shops"), await countOf("payments")], before);
  assert.ok(!/Secret Shop Name|private-file-name|Khata Traders|kh-staff/.test(asked.at(-1)!));
  const u = (await pool.query("SELECT feature, success FROM provider_usage_events WHERE distributor_id=$1", [D])).rows;
  assert.deepEqual(u, [{ feature: "khata_photo", success: true }]);
});

test("who may ask, and what is refused before anything is sent", async () => {
  const n = asked.length;
  assert.equal((await photo("")).status, 401);
  assert.equal((await photo(sr)).status, 403);
  assert.equal((await photo(staff, Buffer.from("not a picture at all"))).status, 400);
  assert.equal((await photo(staff, Buffer.concat([JPG, Buffer.alloc(3 * 1024 * 1024)]))).status, 413);
  const form = new FormData(); form.append("photo", new File([new Uint8Array(JPG)], "x.jpg"));
  assert.equal((await khataRoute.POST(new Request("http://localhost/api/import/khata", { method: "POST", headers: { cookie: staff }, body: form }))).status, 403, "no CSRF token");
  const key = process.env.GROQ_API_KEY; delete process.env.GROQ_API_KEY;
  assert.equal((await photo(staff)).status, 409);
  process.env.GROQ_API_KEY = key;
  assert.equal(asked.length, n);
});

test("a cut page, a used-up free plan and a broken service each say so and give no rows", async () => {
  answer = { text: PAGE, finish: "length" };
  const cut = await photo(staff); assert.equal(cut.status, 422); assert.match(cut.body.error, /top half/); assert.equal(cut.body.page, undefined);
  answer = { status: 429, error: "Limit reached. Please try again in 14m24s." };
  const busy = await photo(staff); assert.equal(busy.status, 503); assert.equal(busy.body.page, undefined);
  answer = { status: 500, error: "secret provider detail" };
  const broken = await photo(staff); assert.equal(broken.status, 502); assert.ok(!JSON.stringify(broken.body).includes("secret provider detail"));
  answer = { text: PAGE };
});

const rows = [
  { shopName: "Rahim Store", number: "KH-181226-AAAA", amount: 6000, dueDate: "2026-12-25", khataDate: "2026-12-18", khataBalance: 6000 },
  { shopName: "Jamal Store", number: "KH-191226-BBBB", amount: 2500, dueDate: "2026-12-26", khataDate: "2026-12-19", khataBalance: 2000, paid: 500, note: "250 taka niye kotha ache" },
];
test("saving: Paid waits for the owner, the note agrees to nothing, a second time adds nothing", async () => {
  const r = await confirm(staff, rows);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const id = r.body.outcomes[1].invoiceId as number;
  assert.equal(r.body.outcomes[1].cashReported, 500);
  const pay = (await pool.query("SELECT amount, matched, reference FROM payments WHERE invoice_id=$1", [id])).rows;
  assert.equal(pay.length, 1); assert.equal(Number(pay[0].amount), 500); assert.ok(!pay[0].matched, "not received money yet");
  assert.equal((await pool.query("SELECT status FROM invoices WHERE id=$1", [id])).rows[0].status, "OPEN");
  assert.equal(await countOf("promises"), 0); assert.equal(await countOf("disputes"), 0);
  const ev = (await pool.query("SELECT details FROM invoice_events WHERE invoice_id=$1 AND kind='copied from khata'", [id])).rows[0].details;
  assert.deepEqual(ev, { date: "2026-12-19", baki: 2500, paid: 500, balance: 2000, note: "250 taka niye kotha ache" });
  const n = [await countOf("invoices"), await countOf("payments")];
  await confirm(staff, rows);
  assert.deepEqual([await countOf("invoices"), await countOf("payments")], n);
});

test("saving: impossible or misplaced khata values are refused", async () => {
  const over = await confirm(staff, [{ ...rows[1], number: "KH-X1", paid: 2600 }]);
  assert.equal(over.body.outcomes?.[0]?.outcome ?? "refused", over.body.outcomes ? "invalid" : "refused");
  assert.equal(Number((await pool.query("SELECT count(*) FROM invoices WHERE number='KH-X1'")).rows[0].count), 0);
  for (const bad of [{ paid: -5 }, { paid: 1.5 }, { paid: "500" }, { note: "x".repeat(701) }, { matched: true }]) assert.equal((await confirm(staff, [{ ...rows[1], number: "KH-X2", ...bad }])).status, 400, JSON.stringify(bad).slice(0, 40));
  assert.equal((await confirm(staff, [{ ...rows[1], number: "KH-X3" }], "csv")).status, 400, "a file may not carry khata fields");
});

test("another distributor's page never touches this one's shops", async () => {
  const other = await user("kh-other", "admin", D2);
  const r = await confirm(other, rows); assert.equal(r.status, 200);
  const owners = (await pool.query("SELECT DISTINCT s.distributor_id AS d FROM invoices i JOIN shops s ON s.id=i.shop_id WHERE i.id = ANY($1)", [r.body.outcomes.map((o: { invoiceId: number }) => o.invoiceId)])).rows;
  assert.deepEqual(owners, [{ d: D2 }]);
});

test("a trial workspace cannot send a photo to the AI", async () => {
  const T = await distributor("Trial Traders"), cookie = await user("kh-trial", "admin", T);
  await pool.query("UPDATE distributors SET status='trial' WHERE id=$1", [T]);
  const n = asked.length, r = await photo(cookie);
  assert.equal(r.status, 403); assert.equal(asked.length, n);
});

test("a shop typed with other Bangla code points is the same shop, and a payment on a known bill is spoken of", async () => {
  const stored = "মা\u09dfের দো\u09dfা স্টোর", id = await db.createShop(stored, "01710000098", 1000, D), n = await countOf("shops");
  const row = { shopName: stored.normalize("NFC"), number: "KH-N1", amount: 700, dueDate: "2026-12-26" };
  const r = await confirm(staff, [row]);
  assert.equal((await pool.query("SELECT shop_id FROM invoices WHERE id=$1", [r.body.outcomes[0].invoiceId])).rows[0].shop_id, id);
  assert.equal(await countOf("shops"), n);
  const again = await confirm(staff, [{ ...row, paid: 300 }]);
  assert.equal(again.body.outcomes[0].outcome, "already_exists"); assert.match(again.body.outcomes[0].reason, /300 was paid; that was not recorded/);
});

test("one business cannot use up everybody's pages", async () => {
  await pool.query("INSERT INTO provider_usage_events(distributor_id,provider,model,feature,request_type,status,success,idempotency_key) SELECT $1,'groq','m','khata_photo','chat','reserved',false,'kh-test-' || generate_series FROM generate_series(1,40)", [D]);
  const n = asked.length, r = await photo(staff);
  assert.equal(r.status, 429); assert.equal(asked.length, n);
});
