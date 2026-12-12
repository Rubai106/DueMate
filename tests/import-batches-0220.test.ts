// v0.22.0 — daily Excel/CSV import: column mapping, no silently dropped
// rows, a recorded batch with per-row outcomes and totals, idempotent
// retries, concurrency-safe duplicate and trial-limit checks, error report.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("import_batches");
after(() => teardownTestSchema(schema, db));
const pool = db.getPool();
const { hashPassword } = await import("../lib/auth.ts");
const { detectColumnMap, sheetRowsToDraftRows, parseCsvText, parseDueDateCell } = await import("../lib/importRows.ts");
const { csvCell } = await import("../lib/csv.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const confirmRoute = await import("../app/api/import/confirm/route.ts");
const templateRoute = await import("../app/api/import/template/route.ts");
const batchRoute = await import("../app/api/import/batches/[id]/route.ts");
const batchesRoute = await import("../app/api/import/batches/route.ts");

const cookieOf = (res: Response) => {
  const g = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  return (g?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
};
const req = (url: string, cookie: string, body?: unknown, method = "POST") =>
  new Request(url, withCsrf({ method, headers: { cookie, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }));
async function user(username: string, role: string, distributorId: number) {
  await pool.query("INSERT INTO users (username, password_hash, role, distributor_id, password_changed_at) VALUES ($1,$2,$3,$4,now())",
    [username, hashPassword("pw-" + username), role, distributorId]);
  return cookieOf(await loginRoute.POST(req("http://localhost/api/auth/login", "", { username, password: "pw-" + username })));
}
const D = (await pool.query("INSERT INTO distributors(name) VALUES('Import Traders') RETURNING id")).rows[0].id as number;
const D2 = (await pool.query("INSERT INTO distributors(name) VALUES('Other') RETURNING id")).rows[0].id as number;
const acct = await user("imp-accountant", "accountant", D);
const sr = await user("imp-sr", "sr", D);
const other = await user("imp-other", "admin", D2);
const confirm = async (cookie: string, rows: unknown[], extra: Record<string, unknown> = {}) => {
  const r = await confirmRoute.POST(req("http://localhost/api/import/confirm", cookie, { rows, sourceKind: "csv", sourceName: "tally-export-2026-12-12.csv", ...extra }));
  return { status: r.status, body: await r.json() };
};
const count = async () => Number((await pool.query("SELECT count(*) FROM invoices WHERE distributor_id=$1", [D])).rows[0].count);

test("column mapping: reordered English headings, Bangla headings, and no heading row", () => {
  const exportRows = [["Date", "Bill No", "Customer Name", "Net Amount", "Due Date"], ["2026-12-01", "B-1", "Rahim Store", "1,250", "15/12/2026"]];
  const m = detectColumnMap(exportRows);
  assert.deepEqual([m.number, m.shopName, m.amount, m.dueDate, m.headerRow], [1, 2, 3, 4, 0]);
  const rows = sheetRowsToDraftRows(exportRows, m);
  assert.deepEqual(rows.map((r) => [r.shopName, r.number, r.amount, r.dueDate]), [["Rahim Store", "B-1", 1250, "2026-12-15"]]);
  const bn = detectColumnMap([["দোকানের নাম", "চালান নং", "টাকা", "শেষ তারিখ"], ["করিম স্টোর", "C-9", "৫০০০", "5/1/2027"]]);
  const bnRows = sheetRowsToDraftRows([["দোকানের নাম", "চালান নং", "টাকা", "শেষ তারিখ"], ["করিম স্টোর", "C-9", "৫০০০", "5/1/2027"]], bn);
  assert.deepEqual(bnRows.map((r) => [r.shopName, r.number, r.amount, r.dueDate]), [["করিম স্টোর", "C-9", 5000, "2027-01-05"]]);
  const plain = detectColumnMap([["Rahim Store", "X-1", "100", "2026-12-20"]]);
  assert.equal(plain.headerRow, -1);
  assert.equal(parseDueDateCell("31/02/2026"), "", "an impossible date is not invented");
});

test("short or broken rows are kept and flagged, never silently dropped", () => {
  const rows = sheetRowsToDraftRows(parseCsvText("shop_name,invoice_number,amount_bdt,due_date\nRahim Store,A-1,500,2026-12-20\nKarim Store,A-2\n,,,\nAlam Store,A-3,abc,2026-12-21\n"));
  assert.equal(rows.length, 3, "the blank line is the only row not shown");
  assert.equal(rows[1].uncertain, true);
  assert.equal(rows[2].uncertain, true);
});

test("a batch records every row's outcome, the totals and who imported it; invoices point to their batch", async () => {
  await pool.query("INSERT INTO shops(name,distributor_id) VALUES('Rahim Store',$1)", [D]);
  const first = await confirm(acct, [{ shopName: "Rahim Store", number: "D-0", amount: 900, dueDate: "2026-12-15" }], { sourceName: "earlier.csv" });
  assert.equal(first.status, 200);
  const r = await confirm(acct, [
    { shopName: "Rahim  Store", number: "D-1", amount: 1000, dueDate: "2026-12-20" },
    { shopName: "rahim store", number: "d-0", amount: 900, dueDate: "2026-12-15" },
    { shopName: "Karim Store", number: "D-2", amount: 0, dueDate: "2026-12-20" },
    { shopName: "Karim Store", number: "D-3", amount: 2500, dueDate: "2026-02-30" },
    { shopName: "Karim Store", number: "D-1", amount: 1000, dueDate: "2026-12-20" },
    { shopName: "Karim Store", number: "D-4", amount: 3000, dueDate: "2026-12-25" },
  ]);
  assert.equal(r.status, 200);
  assert.equal(r.body.created, 2);
  assert.deepEqual(r.body.outcomes.map((o: { outcome: string }) => o.outcome), ["created", "already_exists", "invalid", "invalid", "invalid", "created"]);
  assert.match(r.body.outcomes[4].reason, /appears twice in this file \(first on row 1\)/);
  assert.match(r.body.outcomes[3].reason, /not a real calendar date/);
  const batch = (await pool.query("SELECT * FROM import_batches WHERE id=$1", [r.body.batchId])).rows[0];
  assert.equal(batch.rows_in_file, 6);
  assert.equal(batch.rows_created, 2);
  assert.equal(batch.rows_skipped, 4);
  assert.equal(Number(batch.amount_created), 4000);
  assert.equal(Number(batch.amount_in_file), 1000 + 900 + 2500 + 1000 + 3000);
  assert.equal(batch.source_name, "tally-export-2026-12-12.csv");
  const linked = (await pool.query("SELECT number FROM invoices WHERE import_batch_id=$1 ORDER BY number", [r.body.batchId])).rows.map((x) => x.number);
  assert.deepEqual(linked, ["D-1", "D-4"]);
  assert.equal(Number((await pool.query("SELECT count(*) FROM shops WHERE distributor_id=$1 AND lower(name)='rahim store'", [D])).rows[0].count), 1, "spacing and case differences do not create a duplicate shop");
  await assert.rejects(pool.query("UPDATE import_batches SET rows_created=99"), /append-only/);
  const csv = await (await batchRoute.GET(req(`http://localhost/api/import/batches/${r.body.batchId}?format=csv`, acct, undefined, "GET"), { params: Promise.resolve({ id: String(r.body.batchId) }) })).text();
  assert.match(csv, /row,shop_name,invoice_number,amount_bdt,due_date,result,reason/);
  assert.match(csv, /Not imported — fix and re-upload/);
  const list = await (await batchesRoute.GET(req("http://localhost/api/import/batches", acct, undefined, "GET"))).json();
  assert.ok(list.batches.some((b: { id: number }) => b.id === r.body.batchId));
});

test("re-sending identical content is recognised: 409 naming the earlier batch, nothing written", async () => {
  const rows = [{ shopName: "Alam Store", number: "E-1", amount: 700, dueDate: "2026-12-22" }];
  const a = await confirm(acct, rows);
  const before = await count();
  const b = await confirm(acct, rows);
  assert.equal(a.status, 200);
  assert.equal(b.status, 409);
  assert.equal(b.body.duplicateOf.batchId, a.body.batchId);
  assert.match(b.body.error, /already imported \(batch #\d+/);
  assert.equal(await count(), before);
});

test("two uploads at the same moment: identical content creates one batch; overlapping numbers never error or duplicate", async () => {
  const same = [{ shopName: "Race Shop", number: "F-1", amount: 100, dueDate: "2026-12-22" }];
  const twins = await Promise.all([confirm(acct, same), confirm(acct, same)]);
  assert.deepEqual(twins.map((t) => t.status).sort(), [200, 409]);
  const overlapA = [{ shopName: "Race Shop", number: "F-2", amount: 100, dueDate: "2026-12-22" }, { shopName: "Race Shop", number: "F-3", amount: 100, dueDate: "2026-12-22" }];
  const overlapB = [{ shopName: "Race Shop", number: "F-3", amount: 100, dueDate: "2026-12-22" }, { shopName: "Race Shop", number: "F-4", amount: 100, dueDate: "2026-12-22" }];
  const both = await Promise.all([confirm(acct, overlapA), confirm(acct, overlapB)]);
  assert.deepEqual(both.map((x) => x.status), [200, 200]);
  assert.equal(both[0].body.created + both[1].body.created, 3);
  assert.equal(Number((await pool.query("SELECT count(*) FROM invoices WHERE distributor_id=$1 AND number='F-3'", [D])).rows[0].count), 1);
});

test("a trial workspace over its invoice limit is refused whole: no invoice and no batch", async () => {
  const T = (await pool.query("INSERT INTO distributors(name,status,trial_ends_at) VALUES('Trial Co','trial',now()+interval '30 days') RETURNING id")).rows[0].id as number;
  const owner = await user("imp-trial-owner", "admin", T);
  const rows = Array.from({ length: 101 }, (_, i) => ({ shopName: "Trial Shop", number: `T-${i}`, amount: 10, dueDate: "2026-12-30" }));
  const r = await confirm(owner, rows);
  assert.equal(r.status, 403);
  assert.match(r.body.error, /Trial limit reached: 100 invoices/);
  assert.equal(Number((await pool.query("SELECT count(*) FROM invoices WHERE distributor_id=$1", [T])).rows[0].count), 0);
  assert.equal(Number((await pool.query("SELECT count(*) FROM import_batches WHERE distributor_id=$1", [T])).rows[0].count), 0);
});

test("template, tenant scoping and SR access", async () => {
  const t = await templateRoute.GET(req("http://localhost/api/import/template", acct, undefined, "GET"));
  assert.equal(t.status, 200);
  assert.match(t.headers.get("content-disposition") ?? "", /duemate-invoice-import-template\.csv/);
  assert.match(await t.text(), /shop_name,invoice_number,amount_bdt,due_date/);
  const mine = (await pool.query("SELECT id FROM import_batches WHERE distributor_id=$1 LIMIT 1", [D])).rows[0].id;
  assert.equal((await batchRoute.GET(req(`http://localhost/api/import/batches/${mine}`, other, undefined, "GET"), { params: Promise.resolve({ id: String(mine) }) })).status, 404);
  assert.equal((await confirm(sr, [{ shopName: "X", number: "SR-1", amount: 1, dueDate: "2026-12-22" }])).status, 403);
  assert.equal((await templateRoute.GET(req("http://localhost/api/import/template", sr, undefined, "GET"))).status, 403);
});

test("CSV output neutralises spreadsheet formulas and quotes properly", () => {
  assert.equal(csvCell("=HYPERLINK(\"x\")"), `"'=HYPERLINK(""x"")"`);
  assert.equal(csvCell("+8801711"), "'+8801711");
  assert.equal(csvCell(-500), "-500");
  assert.equal(csvCell("Rahim, Store"), '"Rahim, Store"');
});
