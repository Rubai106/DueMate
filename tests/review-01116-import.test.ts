// v0.11.16 independent-review fix batch — Item 1: import dates.
// Review item 6: impossible calendar dates must fail, in the parser
// AND at confirm — never silently accepted (and never silently rolled
// to March by the Date constructor).
// Route handlers run under plain node via the next/server stub + @/
// alias (same pattern as tests/security.test.ts): handlers called
// directly with Request objects, no network, no server. All dynamic
// imports are at the TOP of this file (see tests/auto-call.test.ts:
// a mid-file top-level await once made the runner fire after() early).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("review_01116_import");

process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";

const auth = await import("../lib/auth.ts");
const importRows = await import("../lib/importRows.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const importConfirmRoute = await import("../app/api/import/confirm/route.ts");

after(async () => {
  delete process.env.CALL_HOURS_START;
  delete process.env.CALL_HOURS_END;
  await teardownTestSchema(schema, db);
});

const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
}

async function bossSession(): Promise<string> {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "boss", password: "bosspass1" }),
    }))
  );
  assert.equal(res.status, 200, "fixture login as boss must succeed");
  const cookie = cookieOf(res);
  assert.ok(cookie);
  return cookie;
}

async function postJson(
  handler: (req: Request, ...args: never[]) => Promise<Response>,
  url: string,
  cookie: string | null,
  body: Record<string, unknown>
): Promise<{ res: Response; body: Record<string, unknown> }> {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (cookie) headers.set("cookie", cookie);
  const res = await handler(new Request(url, withCsrf( { method: "POST", headers, body: JSON.stringify(body) })));
  return { res, body: (await res.json()) as Record<string, unknown> };
}

test("item 1: parser rejects impossible dates, accepts real ones", () => {
  assert.equal(importRows.parseDueDateCell("2026-02-31"), "", "2026-02-31 is not a real date");
  assert.equal(importRows.parseDueDateCell("2026-02-29"), "", "2026 is not a leap year");
  assert.equal(importRows.parseDueDateCell("2024-02-29"), "2024-02-29", "2024 is a leap year");
  assert.equal(importRows.parseDueDateCell("31/02/2026"), "", "31 Feb in dd/mm/yyyy is not real");
  assert.equal(importRows.parseDueDateCell("29/02/2024"), "2024-02-29", "29 Feb 2024 in dd/mm/yyyy is real");
  assert.equal(importRows.parseDueDateCell("2026-13-01"), "", "month 13 is not real");
  assert.equal(importRows.parseDueDateCell("2026-12-05"), "2026-12-05", "a real date still parses");
  assert.equal(importRows.parseDueDateCell("05.12.2026"), "2026-12-05", "dd.mm.yyyy still parses");
  assert.equal(importRows.parseDueDateCell("garbage"), "");
  // A far-future due date is real even though it is beyond the
  // 90-day promise bound — imports have no such bound.
  assert.equal(importRows.parseDueDateCell("2027-06-01"), "2027-06-01");
  assert.equal(importRows.isRealCalendarDate("2026-02-31"), false);
  assert.equal(importRows.isRealCalendarDate("2024-02-29"), true);
});

test("item 1: sheet rows flag an impossible date uncertain, never a clean date", () => {
  const rows = importRows.sheetRowsToDraftRows([
    ["Bad Date Store", "INV-R10", 5000, "2026-02-31"],
    ["Good Store", "INV-R11", 5000, "2026-12-05"],
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].dueDate, "");
  assert.equal(rows[0].uncertain, true, "impossible date makes the row uncertain");
  assert.equal(rows[0].confidence, 75, "only the date point is lost");
  assert.equal(rows[1].dueDate, "2026-12-05");
  assert.equal(rows[1].uncertain, false);
});

test("item 1: confirm rejects 2026-02-31 with a per-row error and saves nothing; a valid date still saves", async () => {
  const boss = await bossSession();
  const bad = await postJson(
    importConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/import/confirm",
    boss,
    {
      rows: [
        { shopName: "Bad Date Store", number: "INV-R12", amount: 5000, dueDate: "2026-02-31" },
        { shopName: "Good Store", number: "INV-R13", amount: 5000, dueDate: "2026-12-05" },
      ],
    }
  );
  assert.equal(bad.res.status, 200);
  assert.equal(bad.body.created, 1, "only the valid row is created");
  assert.deepEqual(bad.body.skipped, ["INV-R12"]);
  const errors = bad.body.errors as { row: string; error: string }[];
  assert.equal(errors.length, 1);
  assert.equal(errors[0].row, "INV-R12");
  assert.match(errors[0].error, /2026-02-31/, "the error names the bad date");
  assert.match(errors[0].error, /not a real calendar date/);
  assert.ok(!(await db.listInvoices()).some((i) => i.number === "INV-R12"), "the bad row was not saved");
  assert.ok((await db.listInvoices()).some((i) => i.number === "INV-R13"), "the good row was saved");
});
