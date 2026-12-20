// Resettable synthetic demo scenario (v0.23.0 follow-up).
//
// WHAT IT IS
//   Seeds ONE isolated, clearly-labelled demo workspace whose records
//   walk the whole collection story in 12 steps, so the Evidence
//   Timeline (/dashboard/evidence) and the Impact definitions
//   (/dashboard/impact) can be shown without touching real data.
//   Every row is synthetic: names, numbers and reasons say DEMO /
//   synthetic, payments carry environment='demo', and the demo user
//   is inactive with a random unusable password (nobody can sign in
//   as it). The scenario is data for looking at, not a login.
//
// THE 12 STEPS (main invoice DEMO-INV-001, ৳50,000)
//    1. Invoice issued to the synthetic demo shop (due 14 days ago).
//    2. Follow-up contact recorded (contact_events, policy allowed).
//    3. Field visit: shop proposes ৳20,000 by a date (staff-entered).
//    4. Retailer confirms the ৳50,000 balance (agreement, not money).
//    5. Promise locked: ৳20,000 by a date.
//    6. Cash ৳20,000 received and owner-confirmed (verified), with a
//       cash_assignments audit row; the promise is kept.
//    7. Dispute opened: synthetic damaged-goods claim.
//    8. Dispute resolved and a ৳5,000 credit note approved for the
//       damaged goods (debt reduction, not cash). Owed: ৳25,000.
//    9. New promise locked: ৳25,000 for the remaining balance.
//   10. Cash ৳10,000 recorded, still pending owner check (shown as
//       pending, never subtracted).
//   11. Second invoice DEMO-INV-002 (৳8,000): payment verified, then
//       allocation reversed with a recorded reason — the amount is
//       owed again and the invoice sits in ALLOCATION_REVIEW.
//   12. A follow-up attempt blocked by collection policy (quiet
//       hours) and recorded as blocked.
//
//   Expected main-invoice explanation afterwards:
//   ৳50,000 − ৳20,000 verified − ৳5,000 approved credit = ৳25,000
//   still owed, ৳25,000 promised, ৳10,000 cash pending check.
//
// GUARD — disposable/demo environments only, never live. ALL must hold:
//   * DUEMATE_DEMO_SCENARIO=true   (explicit opt-in for this script)
//   * DUEMATE_DEMO_DATASET=true    (the existing demo-dataset flag)
//   * DATABASE_URL points at localhost / 127.0.0.1 / [::1]
//   * the database name ends in _demo
//   * in the database itself: dataset_settings.disposable is true and
//     the connected user owns the database — OR the database is still
//     empty of shops (first seed), in which case disposable is set
//     true as part of seeding, exactly like prisma/seed.mjs. A _demo
//     database that already holds non-disposable data is refused:
//     a misnamed live database can never be seeded over.
//   There is no flag to bypass any of this.
//
// USAGE
//   DUEMATE_DEMO_SCENARIO=true DUEMATE_DEMO_DATASET=true \
//   DATABASE_URL=postgresql://…@127.0.0.1:5432/duemate_demo \
//     node scripts/demo-scenario.mjs            # seed (refuses if present)
//     node scripts/demo-scenario.mjs --reset    # wipe disposable DB, reseed
//
//   --reset truncates the whole disposable demo database (the same
//   approach as scripts/reset-demo.mjs: append-only audit tables make
//   row-by-row deletion of one workspace impossible by design) and
//   then seeds the scenario fresh. It refuses unless the database is
//   already marked disposable and owned by the connected user.
//
// Dates are offsets from the seed day so ageing/promises look right
// whenever it runs; the amounts and story never change.
import { randomBytes, scryptSync } from "node:crypto";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { loadEnvFile } from "../lib/load-env.mjs";

export const DEMO_WORKSPACE_NAME = "Sample — DueMate scenario workspace (synthetic)";
export const DEMO_SHOP_NAME = "Synthetic Sample Store";
export const DEMO_INVOICE_NUMBER = "SAMPLE-INV-001";
export const DEMO_INVOICE2_NUMBER = "SAMPLE-INV-002";

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/** Pure environment guard. Returns every reason the run is refused;
 *  an empty list means the environment checks pass (the in-database
 *  disposable/ownership check still runs before any write). */
export function demoScenarioGuard(env = process.env) {
  const reasons = [];
  if (String(env.DUEMATE_DEMO_SCENARIO ?? "").trim().toLowerCase() !== "true")
    reasons.push("DUEMATE_DEMO_SCENARIO=true is required (explicit opt-in)");
  if (String(env.DUEMATE_DEMO_DATASET ?? "").trim().toLowerCase() !== "true")
    reasons.push("DUEMATE_DEMO_DATASET=true is required");
  const raw = String(env.DATABASE_URL ?? "").trim();
  if (!raw) {
    reasons.push("DATABASE_URL is not set");
    return reasons;
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    reasons.push("DATABASE_URL is not a valid URL");
    return reasons;
  }
  if (!LOCAL_HOSTS.includes(url.hostname))
    reasons.push(`DATABASE_URL host “${url.hostname}” is not local — the demo scenario never runs against a remote/live database`);
  const dbName = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (!/(^|_)demo$/.test(dbName))
    reasons.push(`database “${dbName}” does not end in _demo — refusing to seed a database that is not dedicated to demo data`);
  return reasons;
}

export function assertDemoScenarioEnv(env = process.env) {
  const reasons = demoScenarioGuard(env);
  if (reasons.length)
    throw new Error("Refusing to run the demo scenario:\n - " + reasons.join("\n - "));
}

const day = (offset) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const stamp = (offsetDays, hour = 10) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
};

/** Seed the 12-step scenario inside an open transaction. The caller
 *  owns the guard checks; this only writes synthetic demo rows. */
export async function seedDemoScenario(client) {
  const q = (sql, params = []) => client.query(sql, params);
  const one = async (sql, params = []) => (await q(sql, params)).rows[0];

  const distributor = await one(
    "INSERT INTO distributors (name, status) VALUES ($1, 'approved') RETURNING id",
    [DEMO_WORKSPACE_NAME]
  );
  const distributorId = distributor.id;

  // Inactive demo actor for audit rows that need a user. Random
  // password, never printed, account disabled: not a sign-in path.
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(randomBytes(32).toString("hex"), salt, 64).toString("hex");
  const user = await one(
    `INSERT INTO users (username, password_hash, role, distributor_id, active, display_name)
     VALUES ('sample-scenario-owner', $1, 'admin', $2, false, 'Sample scenario actor (synthetic, cannot sign in)')
     RETURNING id`,
    [`${salt}:${hash}`, distributorId]
  );
  const actorId = user.id;

  const shop = await one(
    "INSERT INTO shops (name, phone, weekly_cap, distributor_id) VALUES ($1, '', 50000, $2) RETURNING id",
    [DEMO_SHOP_NAME, distributorId]
  );
  const shopId = shop.id;

  // Step 1 — invoice issued.
  const invoice = await one(
    `INSERT INTO invoices (shop_id, number, amount, due_date, status, created_at)
     VALUES ($1, $2, 50000, $3, 'OPEN', $4) RETURNING id`,
    [shopId, DEMO_INVOICE_NUMBER, day(-14), stamp(-21)]
  );
  const invoiceId = invoice.id;

  // Step 2 — follow-up contact recorded, policy allowed.
  await q(
    `INSERT INTO contact_events (distributor_id, shop_id, invoice_id, event_type, actor, outcome, policy_result, created_at)
     VALUES ($1, $2, $3, 'follow_up', 'sample-scenario', 'allowed', 'Synthetic sample contact; within policy.', $4)`,
    [distributorId, shopId, invoiceId, stamp(-13)]
  );

  // Step 3 — field visit with a proposed amount/date, reviewed.
  await q(
    `INSERT INTO field_visits (distributor_id, shop_id, invoice_id, recorded_by, outcome,
       proposed_amount, proposed_date, note, created_at, reviewed_by, reviewed_at, review_note)
     VALUES ($1, $2, $3, $4, 'proposed_date', 20000, $5,
       'Synthetic sample visit: shop proposed part payment.', $6, $4, $7,
       'Synthetic sample review.')`,
    [distributorId, shopId, invoiceId, actorId, day(-9), stamp(-12), stamp(-12, 15)]
  );

  // Step 4 — retailer confirms the balance (agreement, not money).
  await q(
    `INSERT INTO confirmations (invoice_id, amount, note, created_at)
     VALUES ($1, 50000, 'Synthetic sample balance confirmation.', $2)`,
    [invoiceId, stamp(-11)]
  );

  // Step 5 — promise locked (kept at step 6).
  await q(
    `INSERT INTO promises (invoice_id, amount, promised_date, status, confirmation_source, created_at)
     VALUES ($1, 20000, $2, 'KEPT', 'sample-scenario', $3)`,
    [invoiceId, day(-9), stamp(-11, 12)]
  );

  // Step 6 — cash received and owner-confirmed (verified), with the
  // cash-assignment audit row. Environment 'demo': counted only in a
  // disposable dataset, excluded from impact metrics everywhere.
  const cash = await one(
    `INSERT INTO payments (invoice_id, shop_id, amount, source, reference, matched, environment, paid_at, created_at)
     VALUES ($1, $2, 20000, 'CASH', 'Sample synthetic cash receipt', true, 'demo', $3, $4) RETURNING id`,
    [invoiceId, shopId, day(-9), stamp(-9)]
  );
  await q(
    `INSERT INTO cash_assignments (payment_id, invoice_id, shop_id, actor_id, amount, prior_version, remaining, reason, created_at)
     VALUES ($1, $2, $3, $4, 20000, 1, 30000, 'Synthetic sample: owner confirmed cash against this invoice.', $5)`,
    [cash.id, invoiceId, shopId, actorId, stamp(-9, 12)]
  );

  // Step 7 — dispute opened (synthetic damaged-goods claim).
  await q(
    `INSERT INTO disputes (invoice_id, reason, category, status, resolution_note, created_at)
     VALUES ($1, 'Synthetic sample dispute: part of the delivery arrived damaged.', 'DAMAGED_GOODS', 'RESOLVED',
       'Synthetic sample resolution: damaged part credited by credit note SAMPLE-CN-001.', $2)`,
    [invoiceId, stamp(-7)]
  );

  // Step 8 — credit note approved for the damaged goods.
  const note = await one(
    `INSERT INTO invoice_adjustments (distributor_id, invoice_id, shop_id, reference, category,
       description, amount, reason, status, created_by, created_at, submitted_at, decided_by, decided_at, decision_note)
     VALUES ($1, $2, $3, 'SAMPLE-CN-001', 'damaged', 'Synthetic sample damaged goods', 5000,
       'Synthetic sample: damaged part of the delivery, agreed with the shop.', 'approved',
       $4, $5, $5, $4, $6, 'Synthetic sample approval (self-approved in the scenario).')
     RETURNING id`,
    [distributorId, invoiceId, shopId, actorId, stamp(-6), stamp(-6, 14)]
  );
  await q(
    `INSERT INTO adjustment_events (adjustment_id, actor_user_id, action, from_status, to_status, note, self_approved, created_at)
     VALUES ($1, $2, 'created', NULL, 'draft', 'Synthetic sample credit note.', false, $3),
            ($1, $2, 'submitted', 'draft', 'submitted', 'Synthetic sample submission.', false, $3),
            ($1, $2, 'approved', 'submitted', 'approved', 'Synthetic sample approval.', true, $4)`,
    [note.id, actorId, stamp(-6), stamp(-6, 14)]
  );
  await q("UPDATE invoices SET credited_total = 5000 WHERE id = $1", [invoiceId]);

  // Step 9 — new promise for the remaining ৳25,000.
  await q(
    `INSERT INTO promises (invoice_id, amount, promised_date, status, confirmation_source, created_at)
     VALUES ($1, 25000, $2, 'LOCKED', 'sample-scenario', $3)`,
    [invoiceId, day(5), stamp(-4)]
  );

  // Step 10 — cash recorded, pending owner check (not subtracted).
  await q(
    `INSERT INTO payments (invoice_id, shop_id, amount, source, reference, matched, environment, paid_at, created_at)
     VALUES ($1, $2, 10000, 'CASH', 'Sample synthetic cash awaiting owner check', false, 'demo', $3, $4)`,
    [invoiceId, shopId, day(-1), stamp(-1)]
  );

  // Step 11 — second invoice: verified payment, then reversed.
  const invoice2 = await one(
    `INSERT INTO invoices (shop_id, number, amount, due_date, status, created_at)
     VALUES ($1, $2, 8000, $3, 'ALLOCATION_REVIEW', $4) RETURNING id`,
    [shopId, DEMO_INVOICE2_NUMBER, day(-3), stamp(-10)]
  );
  const reversedPayment = await one(
    `INSERT INTO payments (invoice_id, shop_id, amount, source, reference, matched, environment, paid_at, created_at)
     VALUES ($1, $2, 8000, 'CASH', 'DEMO synthetic cash later reversed', false, 'demo', $3, $4) RETURNING id`,
    [invoice2.id, shopId, day(-5), stamp(-5)]
  );
  await q(
    `INSERT INTO allocation_reversals (payment_id, actor, reason, original_amount, created_at)
     VALUES ($1, $2, 'Synthetic sample reversal: cash was recorded against the wrong invoice.', 8000, $3)`,
    [reversedPayment.id, actorId, stamp(-2)]
  );
  await q(
    `INSERT INTO invoice_events (invoice_id, actor, kind, details, effective_at)
     VALUES ($1, $2, 'allocation reversed', $3, $4)`,
    [
      invoice2.id,
      String(actorId),
      JSON.stringify({
        paymentId: reversedPayment.id,
        amount: 8000,
        reason: "Synthetic sample reversal: cash was recorded against the wrong invoice.",
      }),
      stamp(-2),
    ]
  );

  // Step 12 — follow-up blocked by policy (quiet hours), recorded.
  await q(
    `INSERT INTO contact_events (distributor_id, shop_id, invoice_id, event_type, actor, outcome, policy_result, created_at)
     VALUES ($1, $2, $3, 'follow_up', 'sample-scenario', 'blocked',
       'Synthetic sample: blocked by quiet hours; no contact was made.', $4)`,
    [distributorId, shopId, invoiceId, stamp(0, 3)]
  );

  return { distributorId, shopId, invoiceId, invoice2Id: invoice2.id };
}

async function main() {
  loadEnvFile();
  assertDemoScenarioEnv();
  const reset = process.argv.includes("--reset");
  const { runMigrations } = await import("./migrate.mjs");
  await runMigrations({ databaseUrl: process.env.DATABASE_URL });

  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("LOCK TABLE dataset_settings IN EXCLUSIVE MODE");
    const state = (
      await client.query(
        `SELECT (SELECT disposable FROM dataset_settings) AS disposable,
                current_database() AS db,
                current_user = (SELECT pg_get_userbyid(datdba) FROM pg_database
                                 WHERE datname = current_database()) AS owned,
                (SELECT count(*)::int FROM shops) AS shops,
                EXISTS (SELECT FROM distributors WHERE name = $1) AS scenario_present`,
        [DEMO_WORKSPACE_NAME]
      )
    ).rows[0];

    if (!state.owned)
      throw new Error("Refusing: the connected user does not own this database.");
    if (!state.disposable && state.shops > 0)
      throw new Error(
        "Refusing: this database already holds data and is not marked disposable. " +
          "It may be a live database with a _demo name; the scenario will not seed over it."
      );
    if (reset && !state.disposable)
      throw new Error("Refusing --reset: the database is not marked disposable yet (seed once first).");
    if (state.scenario_present && !reset)
      throw new Error(
        "The sample scenario workspace already exists. Re-run with --reset to wipe the disposable sample database and reseed."
      );

    if (reset) {
      // Same wipe as scripts/reset-demo.mjs. Append-only audit tables
      // refuse row deletes by design, so reset is a whole-database
      // truncate of a disposable demo database — nothing else.
      await client.query(
        "TRUNCATE shops, businesses, users, login_attempts, ai_rate_limits, auto_call_settings RESTART IDENTITY CASCADE"
      );
      // The truncate does not reach distributors; drop the previous
      // scenario workspace row so resets do not accumulate empty ones.
      await client.query("DELETE FROM distributors WHERE name = $1", [DEMO_WORKSPACE_NAME]);
    }
    await client.query("UPDATE dataset_settings SET disposable = true");
    const seeded = await seedDemoScenario(client);
    await client.query("COMMIT");
    console.log(
      `Sample scenario seeded (synthetic, isolated workspace #${seeded.distributorId}).\n` +
        `  ${DEMO_INVOICE_NUMBER}: ৳50,000 − ৳20,000 verified − ৳5,000 credit = ৳25,000 owed, ` +
        `৳25,000 promised, ৳10,000 cash pending check.\n` +
        `  ${DEMO_INVOICE2_NUMBER}: ৳8,000 verified then reversed — owed again, ALLOCATION_REVIEW.\n` +
        `  View: /dashboard/evidence?invoice=${DEMO_INVOICE_NUMBER} (sample dataset only; impact values stay excluded).`
    );
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
