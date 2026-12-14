// Per-workspace plan-limit lock (hardening audit, v0.23.3).
//
// The plan gates in lib/workspace.ts are check-then-create: count the
// workspace's shops/invoices/staff, refuse at the cap, otherwise
// insert. Two concurrent creates could both pass the count check and
// both insert, landing the workspace over its cap. The gate helpers
// and the create helpers run on pool queries (they take no
// transaction client, and lib/workspace.ts is not ours to change),
// so a pg_advisory_xact_lock inside a transaction cannot cover them:
// the lock would live on a different connection from the queries it
// is meant to serialise.
//
// Instead this takes a SESSION advisory lock on one dedicated
// checked-out client and holds it around the whole gate-check +
// create in the route. The key deliberately matches
// confirmImportAtomic's pg_advisory_xact_lock key
// ('duemate:import:<distributorId>', lib/db.ts), so a bulk import
// and a single create for the same workspace also serialise against
// each other instead of racing the same caps. Hash collisions
// between workspaces only cause extra serialisation, never a wrong
// answer.
//
// Waiting callers do NOT hold a pool client while they wait:
// pg_try_advisory_lock is retried with the client released between
// attempts, so a queue of same-workspace creates cannot starve the
// pool and deadlock the lock holder (whose gate/create queries need
// pool clients of their own — the pool must allow at least 2
// clients; the default max is 10). The wait is bounded: after
// PLAN_LOCK_WAIT_MS the caller fails loudly instead of hanging.
// The lock is always released, including when fn throws; if the
// unlock itself fails the client is destroyed so the session lock
// dies with its connection rather than returning to the pool held.

import { getPool } from "./db.ts";

export const PLAN_LOCK_WAIT_MS = 30_000;

const LOCK_SQL =
  "SELECT pg_try_advisory_lock(hashtext('duemate:import:' || $1::text)) AS locked";
const UNLOCK_SQL =
  "SELECT pg_advisory_unlock(hashtext('duemate:import:' || $1::text)) AS unlocked";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Run `fn` (a plan gate check + the create it guards) serialised
 *  per workspace. Different workspaces proceed in parallel. */
export async function withPlanLock<T>(
  distributorId: number,
  fn: () => Promise<T>
): Promise<T> {
  if (!Number.isSafeInteger(distributorId) || distributorId <= 0) {
    throw new Error("withPlanLock: distributorId must be a positive integer");
  }
  const deadline = Date.now() + PLAN_LOCK_WAIT_MS;
  for (;;) {
    const client = await getPool().connect();
    let locked = false;
    let destroyClient = false;
    try {
      const res = await client.query(LOCK_SQL, [distributorId]);
      locked = res.rows[0]?.locked === true;
      if (locked) {
        try {
          return await fn();
        } finally {
          try {
            const un = await client.query(UNLOCK_SQL, [distributorId]);
            if (un.rows[0]?.unlocked !== true) destroyClient = true;
          } catch {
            // Never return a client to the pool still holding the
            // session lock: destroying it ends the session, which
            // releases the lock server-side.
            destroyClient = true;
          }
        }
      }
    } finally {
      client.release(destroyClient ? new Error("plan lock unlock failed") : undefined);
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `withPlanLock: timed out after ${PLAN_LOCK_WAIT_MS}ms waiting for workspace ${distributorId}'s plan lock`
      );
    }
    // Short jittered pause with NO pool client held (see header).
    await sleep(10 + Math.floor(Math.random() * 30));
  }
}
