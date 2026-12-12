// v0.22.2 — server-side import-confirm protection.
//
// These tests call the route handler directly, bypassing ImportPanel
// and its browser spreadsheet guards, exactly as a signed-in user with
// a hand-written API request could. Structural abuse must be refused
// before any database write; the snapshot helper proves shops,
// invoices, balances and import_batches are unchanged afterwards.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { register } from "node:module";
import { withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("import_confirm_security");
after(() => teardownTestSchema(schema, db));
const pool = db.getPool();
const { hashPassword } = await import("../lib/auth.ts");
const { sheetRowsToDraftRows } = await import("../lib/importRows.ts");
const { IMPORT_CONFIRM_LIMITS } = await import("../lib/importConfirmValidation.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const confirmRoute = await import("../app/api/import/confirm/route.ts");

const cookieOf = (res: Response) => {
  const g = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  return (g?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
};

const D = (
  await pool.query("INSERT INTO distributors(name) VALUES('Import Security Traders') RETURNING id")
).rows[0].id as number;
await pool.query(
  "INSERT INTO users (username, password_hash, role, distributor_id, password_changed_at) VALUES ($1,$2,'accountant',$3,now())",
  ["imp-sec-accountant", hashPassword("pw-imp-sec"), D]
);
const login = await loginRoute.POST(
  new Request(
    "http://localhost/api/auth/login",
    withCsrf({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "imp-sec-accountant", password: "pw-imp-sec" }),
    })
  )
);
assert.equal(login.status, 200);
const cookie = cookieOf(login);
assert.ok(cookie);

async function snapshot(): Promise<string> {
  const shops = (await pool.query(
    "SELECT id, name, phone, weekly_cap, distributor_id, business_id FROM shops WHERE distributor_id=$1 ORDER BY id",
    [D]
  )).rows;
  const invoices = (await pool.query(
    "SELECT id, shop_id, number, amount, due_date, status, distributor_id, import_batch_id FROM invoices WHERE distributor_id=$1 ORDER BY id",
    [D]
  )).rows;
  const balances = (await pool.query(
    `SELECT f.id, f.amount, f.allocated_total, f.credited_total, f.collectible,
            f.pending_declarations, f.pending_adjustments, f.status
       FROM invoice_financial_state f
       JOIN shops s ON s.id=f.shop_id
      WHERE s.distributor_id=$1
      ORDER BY f.id`,
    [D]
  )).rows;
  const batches = (await pool.query(
    `SELECT id, distributor_id, created_by, source_kind, source_name, source_sha256,
            rows_in_file, rows_created, rows_skipped, amount_in_file, amount_created, outcomes
       FROM import_batches
      WHERE distributor_id=$1
      ORDER BY id`,
    [D]
  )).rows;
  return createHash("sha256")
    .update(JSON.stringify({ shops, invoices, balances, batches }))
    .digest("hex");
}

async function postRaw(
  body: string,
  headers: Record<string, string> = {}
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await confirmRoute.POST(
    new Request(
      "http://localhost/api/import/confirm",
      withCsrf({
        method: "POST",
        headers: { cookie, "Content-Type": "application/json", ...headers },
        body,
      })
    )
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const postJson = (body: unknown) => postRaw(JSON.stringify(body));
const validRow = (number: string) => ({
  shopName: "Security Store",
  number,
  amount: 1250,
  dueDate: "2027-01-15",
});

test("legitimate English and Bangla sheet rows still import end to end", async () => {
  const en = sheetRowsToDraftRows([
    ["Shop name", "Invoice number", "Amount", "Due date"],
    ["Rahim Store", "SEC-EN-1", "1,250", "15/01/2027"],
  ]).map(({ shopName, number, amount, dueDate, uncertain }) => ({
    shopName,
    number,
    amount,
    dueDate,
    uncertain,
  }));
  const bn = sheetRowsToDraftRows([
    ["দোকানের নাম", "চালান নং", "টাকা", "শেষ তারিখ"],
    ["করিম স্টোর", "SEC-BN-1", "৫০০০", "5/1/2027"],
  ]).map(({ shopName, number, amount, dueDate, uncertain }) => ({
    shopName,
    number,
    amount,
    dueDate,
    uncertain,
  }));

  const r = await postJson({
    rows: [...en, ...bn],
    sourceKind: "xlsx",
    sourceName: "daily-import.xlsx",
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.created, 2);
  const numbers = (await pool.query(
    "SELECT number FROM invoices WHERE distributor_id=$1 ORDER BY number",
    [D]
  )).rows.map((row: { number: string }) => row.number);
  assert.deepEqual(numbers, ["SEC-BN-1", "SEC-EN-1"]);
});

test("oversized bodies are refused before parsing and write nothing", async () => {
  const before = await snapshot();

  const declared = await postRaw(JSON.stringify({ rows: [validRow("SEC-DECLARED")] }), {
    "Content-Length": String(IMPORT_CONFIRM_LIMITS.maxBodyBytes + 1),
  });
  assert.equal(declared.status, 413);

  const streamed = await postRaw(
    `{"rows":[${JSON.stringify(validRow("SEC-STREAMED"))}],"padding":"${"x".repeat(
      IMPORT_CONFIRM_LIMITS.maxBodyBytes
    )}"}`
  );
  assert.equal(streamed.status, 413);

  assert.equal(await snapshot(), before);
});

test("row-count, content-type and malformed JSON limits reject whole and write nothing", async () => {
  const before = await snapshot();

  const tooMany = await postJson({
    rows: Array.from({ length: IMPORT_CONFIRM_LIMITS.maxRows + 1 }, (_, i) =>
      validRow(`SEC-MANY-${i}`)
    ),
    sourceKind: "csv",
    sourceName: "too-many.csv",
  });
  assert.equal(tooMany.status, 413);
  assert.match(String(tooMany.body.error), /10,000/);

  const wrongType = await postRaw(JSON.stringify({ rows: [validRow("SEC-TYPE")] }), {
    "Content-Type": "text/plain",
  });
  assert.equal(wrongType.status, 415);

  const malformed = await postRaw('{"rows":[');
  assert.equal(malformed.status, 400);

  assert.equal(await snapshot(), before);
});

test("malformed objects, wrong types, unsupported fields and prototype keys write nothing", async () => {
  const before = await snapshot();
  const cases: unknown[] = [
    [],
    { rows: {} },
    { rows: [null] },
    { rows: [["Security Store", "SEC-ARR", 100, "2027-01-15"]] },
    { rows: [{ ...validRow("SEC-EXTRA"), balance: 999 }] },
    { rows: [validRow("SEC-TOP")], distributorId: 999 },
    { rows: [{ ...validRow("SEC-SHOP"), shopName: { name: "Security Store" } }] },
    { rows: [{ ...validRow("SEC-NUM"), number: ["SEC-NUM"] }] },
    { rows: [{ ...validRow("SEC-AMT"), amount: "1250" }] },
    { rows: [{ ...validRow("SEC-AMT2"), amount: true }] },
    { rows: [{ ...validRow("SEC-AMT3"), amount: null }] },
    { rows: [{ ...validRow("SEC-DATE"), dueDate: 20270115 }] },
    { rows: [{ ...validRow("SEC-DATE2"), dueDate: "2027-01-15-extra" }] },
    { rows: [{ ...validRow("SEC-UNC"), uncertain: "false" }] },
    { rows: [{ ...validRow("SEC-CONF"), confidence: "41" }] },
    { rows: [{ ...validRow("SEC-CONF2"), confidence: 101 }] },
    { rows: [validRow("SEC-KIND")], sourceKind: { kind: "csv" } },
    { rows: [validRow("SEC-KIND2")], sourceKind: "xml" },
    { rows: [validRow("SEC-SRC")], sourceName: { name: "daily.csv" } },
    { rows: [validRow("SEC-SRC2")], sourceName: "x".repeat(201) },
  ];

  for (const body of cases) {
    const r = await postJson(body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(typeof r.body.error, "string");
    assert.doesNotMatch(String(r.body.error), /at .*\.ts|node_modules|SELECT|INSERT/i);
  }

  const proto = await postRaw(
    '{"rows":[{"shopName":"Security Store","number":"SEC-PROTO","amount":100,"dueDate":"2027-01-15","__proto__":{"polluted":true}}]}'
  );
  assert.equal(proto.status, 400);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);

  assert.equal(await snapshot(), before);
});

test("extremely long shop names and invoice references reject whole and write nothing", async () => {
  const before = await snapshot();

  const longShop = await postJson({
    rows: [{ ...validRow("SEC-LONG-SHOP"), shopName: "দ".repeat(201) }],
  });
  assert.equal(longShop.status, 400);
  assert.match(String(longShop.body.error), /shop name is too long/);

  const longNumber = await postJson({
    rows: [{ ...validRow("SEC-LONG-NUM"), number: "N".repeat(101) }],
  });
  assert.equal(longNumber.status, 400);
  assert.match(String(longNumber.body.error), /invoice number is too long/);

  assert.equal(await snapshot(), before);
});

test("domain-invalid amounts and impossible dates cannot create ledger rows or overflow totals", async () => {
  const ledgerBefore = await pool.query(
    `SELECT
       (SELECT count(*)::int FROM shops WHERE distributor_id=$1) AS shops,
       (SELECT count(*)::int FROM invoices WHERE distributor_id=$1) AS invoices,
       (SELECT coalesce(sum(amount),0)::bigint FROM invoices WHERE distributor_id=$1) AS face`,
    [D]
  );

  const r = await postJson({
    rows: [
      { ...validRow("SEC-NEG"), amount: -500 },
      { ...validRow("SEC-HUGE"), amount: 1e308 },
      { ...validRow("SEC-FRAC"), amount: 10.5 },
      { ...validRow("SEC-BADDATE"), dueDate: "2027-02-31" },
      { ...validRow("SEC-FMTDATE"), dueDate: "15/01/2027" },
      { ...validRow(""), shopName: "" },
    ],
    sourceKind: "csv",
    sourceName: "invalid-domain.csv",
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.created, 0);
  assert.deepEqual(
    (r.body.outcomes as { outcome: string }[]).map((o) => o.outcome),
    ["invalid", "invalid", "invalid", "invalid", "invalid", "invalid"]
  );

  const ledgerAfter = await pool.query(
    `SELECT
       (SELECT count(*)::int FROM shops WHERE distributor_id=$1) AS shops,
       (SELECT count(*)::int FROM invoices WHERE distributor_id=$1) AS invoices,
       (SELECT coalesce(sum(amount),0)::bigint FROM invoices WHERE distributor_id=$1) AS face`,
    [D]
  );
  assert.deepEqual(ledgerAfter.rows, ledgerBefore.rows);

  const batch = (await pool.query(
    "SELECT amount_in_file, amount_created, rows_created FROM import_batches WHERE id=$1",
    [r.body.batchId]
  )).rows[0];
  assert.equal(
    Number(batch.amount_in_file),
    3750,
    "only in-range amounts are totalled; huge invalid amounts do not overflow batch totals"
  );
  assert.equal(Number(batch.amount_created), 0);
  assert.equal(batch.rows_created, 0);
});

test("direct database-layer calls enforce the same structural gate", async () => {
  const before = await snapshot();
  await assert.rejects(
    db.confirmImportAtomic(
      [{ shopName: "x".repeat(201), number: "SEC-DB", amount: 100, dueDate: "2027-01-15" }] as never,
      D,
      undefined,
      { createdBy: 1, sourceKind: "manual", sourceName: "" }
    ),
    /shop name is too long/
  );
  assert.equal(await snapshot(), before);
});

test("the 10,000-row boundary is accepted; 10,001 rows write nothing", async () => {
  const rows = Array.from({ length: IMPORT_CONFIRM_LIMITS.maxRows }, (_, i) => ({
    shopName: "Boundary Store",
    number: `SEC-BND-${String(i + 1).padStart(5, "0")}`,
    amount: 1,
    dueDate: "2027-01-15",
  }));
  const accepted = await postJson({
    rows,
    sourceKind: "csv",
    sourceName: "boundary-10000.csv",
  });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body).slice(0, 500));
  assert.equal(accepted.body.created, IMPORT_CONFIRM_LIMITS.maxRows);

  const before = await snapshot();
  const rejected = await postJson({
    rows: [...rows, validRow("SEC-BND-EXTRA")],
    sourceKind: "csv",
    sourceName: "boundary-10001.csv",
  });
  assert.equal(rejected.status, 413);
  assert.equal(await snapshot(), before);
});
