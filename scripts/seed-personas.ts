// v0.22.0 — SYNTHETIC persona and scale data for local E2E and
// performance runs. Every shop, person and amount is generated; nothing is
// copied from a real distributor or retailer. Shop names say "Synthetic".
//
//   DATABASE_URL=postgres://…/duemate_scale_demo \
//   node --experimental-strip-types scripts/seed-personas.ts [--scale 0|100|500|2500] [--invoices N]
//
// Refuses any database whose name does not end in "_demo".
//
// Personas (from the production brief):
//   A  95 shops, 65 buying on credit, 1 SR
//   B 340 shops, 230 on credit, 3 SRs
//   C 480 shops, 310 on credit, 6 SRs
// --scale N adds a workspace "Scale N" with N shops and --invoices invoices
// (default 10,000) for the performance profile.
import pg from "pg";
import { hashPassword } from "../lib/auth.ts";

const url = process.env.DATABASE_URL ?? "";
if (!/_demo$/.test(new URL(url).pathname)) throw new Error("refusing: the database name must end in _demo");
const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const scaleShops = Number(arg("--scale", "0"));
const scaleInvoices = Number(arg("--invoices", "10000"));

interface Persona { key: string; name: string; shops: number; credit: number; srs: number; invoices: number }
const PERSONAS: Persona[] = [
  { key: "a", name: "Persona A Distribution (synthetic)", shops: 95, credit: 65, srs: 1, invoices: 260 },
  { key: "b", name: "Persona B Distribution (synthetic)", shops: 340, credit: 230, srs: 3, invoices: 1150 },
  { key: "c", name: "Persona C Distribution (synthetic)", shops: 480, credit: 310, srs: 6, invoices: 1860 },
];
if (scaleShops > 0) PERSONAS.push({ key: `s${scaleShops}`, name: `Scale ${scaleShops} (synthetic)`, shops: scaleShops, credit: Math.ceil(scaleShops * 0.7), srs: Math.max(1, Math.round(scaleShops / 80)), invoices: scaleInvoices });

const pool = new pg.Pool({ connectionString: url, max: 2 });

async function seed(p: Persona) {
  const c = await pool.connect();
  const t0 = Date.now();
  try {
    await c.query("BEGIN");
    const d = (await c.query("INSERT INTO distributors(name) VALUES($1) RETURNING id", [p.name])).rows[0].id as number;
    const user = async (username: string, role: string) =>
      (await c.query("INSERT INTO users(username,password_hash,role,distributor_id,password_changed_at) VALUES($1,$2,$3,$4,now()) RETURNING id",
        [username, hashPassword(`${username}-pass`), role, d])).rows[0].id as number;
    const owner = await user(`persona-${p.key}-owner`, "admin");
    const accountant = await user(`persona-${p.key}-accountant`, "accountant");
    await user(`persona-${p.key}-staff`, "staff");
    const srs: number[] = [];
    for (let i = 1; i <= p.srs; i++) srs.push(await user(`persona-${p.key}-sr${i}`, "sr"));
    const routes: number[] = [];
    for (let i = 0; i < p.srs; i++) routes.push((await c.query("INSERT INTO routes(distributor_id,name,sr_user_id) VALUES($1,$2,$3) RETURNING id", [d, `Route ${i + 1}`, srs[i]])).rows[0].id);
    // Shops — 90% on a route, round-robin; columns as the app's createShop inserts them.
    const shopIds = (await c.query(
      `INSERT INTO shops(name, phone, weekly_cap, distributor_id)
       SELECT format('%s Synthetic Shop %s', $2::text, lpad(g::text, 4, '0')), '', 100000, $1
       FROM generate_series(1, $3) g RETURNING id`, [d, p.key.toUpperCase(), p.shops])).rows.map((r) => r.id as number);
    for (let i = 0; i < shopIds.length; i++) if (i % 10 !== 9) await c.query("UPDATE shops SET route_id=$1 WHERE id=$2", [routes[i % routes.length], shopIds[i]]);
    // Invoices on the credit shops; due dates spread from 10 days ahead to 75 days late.
    await c.query(
      `INSERT INTO invoices(shop_id, number, amount, due_date, distributor_id)
       SELECT ($2::int[])[1 + (g % $3)], format('%s-%s', upper($4::text), lpad(g::text, 6, '0')),
              500 + ((g * 7919) % 60) * 250, ((now() AT TIME ZONE 'Asia/Dhaka')::date + 10 - ((g * 37) % 86)), $1
       FROM generate_series(1, $5) g`,
      [d, shopIds.slice(0, p.credit), p.credit, p.key, p.invoices]);
    // Verified cash on ~30%, part-payments; pending cash on ~5%.
    await c.query(
      `INSERT INTO payments(invoice_id, shop_id, amount, source, reference, matched, environment, idempotency_key)
       SELECT i.id, i.shop_id, (i.amount * 2) / 5, 'CASH', 'persona seed', true, 'operational', 'persona-v-' || i.id
       FROM invoices i WHERE i.distributor_id = $1 AND i.id % 10 IN (1,4,7)`, [d]);
    await c.query(
      `INSERT INTO payments(invoice_id, shop_id, amount, source, reference, matched, environment, idempotency_key)
       SELECT i.id, i.shop_id, 300, 'CASH', 'persona seed pending', false, 'operational', 'persona-p-' || i.id
       FROM invoices i WHERE i.distributor_id = $1 AND i.id % 20 = 3`, [d]);
    // Disputes on ~3%.
    await c.query(`INSERT INTO disputes(invoice_id, reason) SELECT id, 'Synthetic: retailer says quantity was short' FROM invoices WHERE distributor_id = $1 AND id % 33 = 5`, [d]);
    await c.query(`UPDATE invoices SET status='DISPUTED' WHERE distributor_id = $1 AND id % 33 = 5`, [d]);
    // Credit notes: ~2% approved, ~1% waiting.
    await c.query(
      `INSERT INTO invoice_adjustments(distributor_id, invoice_id, shop_id, reference, category, description, quantity, amount, reason, status,
         created_by, submitted_at, decided_by, decided_at)
       SELECT $1, i.id, i.shop_id, 'CN-' || lpad(row_number() OVER (ORDER BY i.id)::text, 5, '0'),
              CASE WHEN i.id % 2 = 0 THEN 'return' ELSE 'damaged' END, 'Synthetic returned cartons', 2, 250,
              'Synthetic seed', CASE WHEN i.id % 3 = 0 THEN 'submitted' ELSE 'approved' END,
              $2, now(), CASE WHEN i.id % 3 = 0 THEN NULL ELSE $3::int END, CASE WHEN i.id % 3 = 0 THEN NULL ELSE now() END
       FROM invoices i WHERE i.distributor_id = $1 AND i.id % 50 = 11 AND i.status = 'OPEN' AND i.amount >= 2000`, [d, accountant, owner]);
    await c.query(
      `UPDATE invoices i SET credited_total = a.total FROM
         (SELECT invoice_id, sum(amount) AS total FROM invoice_adjustments WHERE distributor_id = $1 AND status = 'approved' GROUP BY 1) a
       WHERE i.id = a.invoice_id`, [d]);
    // A few field visits per SR.
    for (const sr of srs) {
      await c.query(
        `INSERT INTO field_visits(distributor_id, shop_id, recorded_by, outcome, proposed_amount, proposed_date, note)
         SELECT $1, s.id, $2, 'proposed_date', 2000, (now() AT TIME ZONE 'Asia/Dhaka')::date + 5, 'Synthetic visit'
         FROM shops s JOIN routes r ON r.id = s.route_id WHERE r.sr_user_id = $2 LIMIT 3`, [d, sr]);
    }
    await c.query("COMMIT");
    console.log(`seeded ${p.name}: workspace ${d}, ${p.shops} shops (${p.credit} on credit), ${p.invoices} invoices, ${p.srs} SR — ${Date.now() - t0} ms`);
    return d;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}

for (const p of PERSONAS) await seed(p);
await pool.query("ANALYZE");
await pool.end();
console.log("Logins: persona-<a|b|c|sN>-<owner|accountant|staff|sr1…> with password '<username>-pass' (local synthetic data only).");
