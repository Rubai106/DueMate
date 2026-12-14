import { test, after } from "node:test"; import assert from "node:assert/strict";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("maximprove");
const intel = await import("../lib/intelligence-db.ts");
after(() => teardownTestSchema(schema, db));
test("snapshot idempotent, tenant-scoped, immutable to later ledger change", async () => {
  const pool = db.getPool();
  const d = (await pool.query("INSERT INTO distributors(name) VALUES('A'),('B') RETURNING id")).rows;
  const shop = (await pool.query("INSERT INTO shops(name,distributor_id) VALUES('S1',$1) RETURNING id",[d[0].id])).rows[0];
  await pool.query("INSERT INTO invoices(shop_id,number,amount,due_date,distributor_id) VALUES($1,'INV-1',10000,'2026-12-01',$2)",[shop.id,d[0].id]);
  const s1:any = await intel.captureSnapshot(d[0].id,"2026-12-14","test");
  const s2:any = await intel.captureSnapshot(d[0].id,"2026-12-14","test");
  assert.equal(s1.id,s2.id); assert.equal(Number(s1.total_outstanding),10000);
  await pool.query("UPDATE invoices SET amount=50000 WHERE number='INV-1'");
  const again:any = await intel.captureSnapshot(d[0].id,"2026-12-14","test");
  assert.equal(Number(again.total_outstanding),10000);
  assert.equal((await intel.listSnapshots(d[1].id)).length,0);
});
test("usage idempotent + plan seeded pricing unset", async () => {
  const u={distributorId:null,provider:"groq",model:"m",feature:"f",requestType:"chat",success:true,inputTokens:10,outputTokens:5,idempotencyKey:"k1"};
  assert.ok(await intel.recordUsage(u)); assert.equal(await intel.recordUsage(u),null);
  const p:any=await intel.currentPlan(1); if(p) assert.equal(p.price_minor,null);
});
test("export tenant scoped with dictionary", async () => {
  const files=await intel.exportWorkspace(999999);
  assert.match(files["DATA-DICTIONARY.md"],/not payments/);
  assert.equal(files["shops.json"],"[]");
});
