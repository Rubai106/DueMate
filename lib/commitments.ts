// v0.24.0 — the commitment lifecycle and two-way commitments.
//
//   discussion (follow_up_reviews 'discussed', no terms)
//     → proposal (commitment_proposals 'awaiting_retailer', recorded by staff)
//     → retailer answer (own bill link, or staff-attested in person)
//     → confirmed commitment (promises LOCKED, proposal_id set)
//     → due → kept / broken (existing promise lifecycle)
//
// Nothing in this file lets a staff member confirm on the retailer's
// behalf: recordProposal validates the terms against every Promise Lock
// rule (balance, cap, dispute gate, dates, one active commitment) by
// attempting the lock inside a SAVEPOINT and rolling it back, then stores
// only the proposal. decideProposalAsRetailer is reached from the
// retailer's own link session, or from the staff session recording an
// in-person answer with the retailer present (staff-attested).
import { getPool, withTx, lockPromiseAtomic } from "./db.ts";
import { isRealCalendarDate } from "./importRows.ts";
import type { PoolClient } from "pg";

export type ProposalChannel = "phone" | "in_person" | "visit" | "dashboard";
export const PROPOSAL_EXPIRY_DAYS = 14;

export interface ProposalInput {
  invoiceId: number;
  amount: number;
  date: string;
  proposedBy: "retailer" | "distributor";
  retailerSaidYes?: boolean;
  channel: ProposalChannel;
  version?: number;
  note?: string;
  key?: string;
  amendsId?: number;
}

type Result = { status: number; error?: string; [k: string]: unknown };
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

/** Mark proposals that can no longer be confirmed as expired. */
async function expireStale(c: PoolClient | ReturnType<typeof getPool>, where: string, args: unknown[]) {
  await c.query(
    `UPDATE commitment_proposals SET status='expired', decided_via='system', decided_at=now()
     WHERE status='awaiting_retailer' AND (created_at < now() - interval '${PROPOSAL_EXPIRY_DAYS} days'
       OR promised_date < (now() AT TIME ZONE 'Asia/Dhaka')::date) AND ${where}`,
    args
  );
}

export async function recordProposal(tenant: number, actor: number, input: ProposalInput, tx?: PoolClient): Promise<Result> {
  const { invoiceId, amount, date, proposedBy, channel } = input;
  if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0) return { status: 400, error: "Choose an invoice." };
  if (!Number.isSafeInteger(amount) || amount <= 0) return { status: 400, error: "Enter a whole taka amount." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { status: 400, error: "Enter the date as yyyy-mm-dd." };
  if (!["retailer", "distributor"].includes(proposedBy)) return { status: 400, error: "Say who proposed the terms." };
  if (!["phone", "in_person", "visit", "dashboard"].includes(channel)) return { status: 400, error: "Unknown channel." };
  const note = (input.note ?? "").trim().slice(0, 300);
  if (input.key !== undefined && !UUID.test(input.key)) return { status: 400, error: "Invalid request key." };
  const run = async (c: PoolClient): Promise<Result> => {
    if (input.key) {
      const prior = (await c.query(
        "SELECT id, invoice_id, amount, promised_date::text AS d FROM commitment_proposals WHERE distributor_id=$1 AND recorded_by=$2 AND request_key=$3",
        [tenant, actor, input.key])).rows[0];
      if (prior) return prior.invoice_id === invoiceId && prior.amount === amount && prior.d === date
        ? { status: 200, duplicate: true, proposalId: prior.id, state: "awaiting_retailer" }
        : { status: 409, error: "This request already recorded different terms. Refresh." };
    }
    const inv = (await c.query(
      `SELECT i.id, i.shop_id, i.balance_version FROM invoices i JOIN shops s ON s.id=i.shop_id
       WHERE i.id=$1 AND s.distributor_id=$2 AND i.distributor_id=$2`, [invoiceId, tenant])).rows[0];
    if (!inv) return { status: 404, error: "invoice not found" };
    if (input.version !== undefined && input.version !== inv.balance_version)
      return { status: 409, error: "The balance changed. Review the current amount." };
    // Validate every Promise Lock rule by attempting the lock, then undo it.
    await c.query("SAVEPOINT proposal_check");
    const check = await lockPromiseAtomic(invoiceId, amount, date, { distributorId: tenant, source: "validation" }, c);
    await c.query("ROLLBACK TO SAVEPOINT proposal_check");
    if (!check.ok) return { status: /exceeds the outstanding|date|days from today|past|positive/i.test(check.error) ? 400 : 409, error: check.error, duplicate: check.duplicate };
    if (input.amendsId !== undefined) {
      const old = (await c.query(
        "SELECT id, status FROM commitment_proposals WHERE id=$1 AND distributor_id=$2 AND invoice_id=$3 FOR UPDATE",
        [input.amendsId, tenant, invoiceId])).rows[0];
      if (!old) return { status: 404, error: "The proposal being amended was not found." };
      if (old.status !== "awaiting_retailer") return { status: 409, error: "Only a proposal still awaiting the retailer can be amended." };
    }
    // A newer proposal replaces older ones still awaiting the retailer —
    // kept as 'superseded', never deleted, never touching a commitment.
    await c.query(
      `UPDATE commitment_proposals SET status='superseded', decided_via='system', decided_at=now()
       WHERE invoice_id=$1 AND distributor_id=$2 AND status='awaiting_retailer'`, [invoiceId, tenant]);
    const row = (await c.query(
      `INSERT INTO commitment_proposals(distributor_id, shop_id, invoice_id, amount, promised_date, proposed_by, retailer_said_yes,
         channel, recorded_by, balance_version, amends_id, note, request_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [tenant, inv.shop_id, invoiceId, amount, date, proposedBy, input.retailerSaidYes === true, channel, actor,
        inv.balance_version, input.amendsId ?? null, note, input.key ?? null])).rows[0];
    return { status: 201, proposalId: Number(row.id), state: "awaiting_retailer", amount, date, currency: "BDT" };
  };
  return tx ? run(tx) : withTx(run);
}

export async function withdrawProposal(tenant: number, actor: number, id: number): Promise<Result> {
  return withTx(async (c) => {
    const p = (await c.query("SELECT status FROM commitment_proposals WHERE id=$1 AND distributor_id=$2 FOR UPDATE", [id, tenant])).rows[0];
    if (!p) return { status: 404, error: "proposal not found" };
    if (p.status !== "awaiting_retailer") return { status: 409, error: "This proposal has already been decided." };
    await c.query("UPDATE commitment_proposals SET status='withdrawn', decided_via='staff-withdrawal', decided_at=now() WHERE id=$1", [id]);
    void actor;
    return { status: 200, state: "withdrawn" };
  });
}

/** Record the retailer's decision. `via` says how it arrived: their
 *  own bill link, or staff-attested in person with the retailer present. */
export async function decideProposalAsRetailer(shopId: number, id: number, decision: "confirm" | "decline",
  via: "retailer-link" | "retailer-in-person"): Promise<Result> {
  return withTx(async (c) => {
    await c.query("SELECT id FROM shops WHERE id=$1 FOR NO KEY UPDATE", [shopId]);
    await expireStale(c, "shop_id=$1", [shopId]);
    const p = (await c.query(
      "SELECT * FROM commitment_proposals WHERE id=$1 AND shop_id=$2 FOR UPDATE", [id, shopId])).rows[0];
    if (!p) return { status: 404, error: "Proposal not found" };
    if (p.status !== "awaiting_retailer")
      return { status: 409, error: p.status === "expired" ? "This proposal has expired. Ask your distributor for a new one." : "This proposal has already been decided." };
    if (decision === "decline") {
      await c.query("UPDATE commitment_proposals SET status='declined', decided_via=$2, decided_at=now() WHERE id=$1", [id, via]);
      return { status: 200, state: "declined" };
    }
    await c.query("SELECT set_config('duemate.actor',$1,true)", ["retailer:" + shopId]);
    const lock = await lockPromiseAtomic(p.invoice_id, p.amount, String(p.promised_date instanceof Date ? p.promised_date.toISOString().slice(0, 10) : p.promised_date).slice(0, 10),
      { shopId, source: via, key: `proposal-${p.id}`, expectedVersion: p.balance_version }, c);
    if (!lock.ok) return { status: 409, error: lock.error };
    await c.query("UPDATE promises SET proposal_id=$1 WHERE id=$2", [id, lock.promiseId]);
    await c.query("UPDATE commitment_proposals SET status='confirmed', decided_via=$2, decided_at=now(), promise_id=$3 WHERE id=$1",
      [id, via, lock.promiseId]);
    return { status: 201, state: "confirmed", reference: lock.reference, promiseId: lock.promiseId, amount: p.amount };
  });
}

export interface ProposalRow {
  id: number; shop_id: number; shop_name: string; invoice_id: number; invoice_number: string; amount: number; promised_date: string;
  proposed_by: string; retailer_said_yes: boolean; channel: string; recorded_by_name: string; status: string; decided_via: string | null;
  decided_at: string | null; promise_id: number | null; amends_id: number | null; note: string; created_at: string;
}

const PROPOSAL_SELECT = `SELECT p.id, p.shop_id, s.name AS shop_name, p.invoice_id, i.number AS invoice_number, p.amount,
  p.promised_date::text AS promised_date, p.proposed_by, p.retailer_said_yes, p.channel, u.username AS recorded_by_name, p.status,
  p.decided_via, p.decided_at, p.promise_id, p.amends_id, p.note, p.created_at
  FROM commitment_proposals p JOIN shops s ON s.id=p.shop_id JOIN invoices i ON i.id=p.invoice_id JOIN users u ON u.id=p.recorded_by`;

export async function listProposals(tenant: number, opts: { shopId?: number; open?: boolean; limit?: number } = {}): Promise<ProposalRow[]> {
  const pool = getPool();
  await expireStale(pool, "distributor_id=$1", [tenant]);
  const args: unknown[] = [tenant];
  let where = "p.distributor_id=$1";
  if (opts.shopId) { args.push(opts.shopId); where += ` AND p.shop_id=$${args.length}`; }
  if (opts.open) where += " AND p.status='awaiting_retailer'";
  args.push(Math.min(500, opts.limit ?? 200));
  return (await pool.query(`${PROPOSAL_SELECT} WHERE ${where} ORDER BY p.id DESC LIMIT $${args.length}`, args)).rows;
}

/** Proposals awaiting this retailer — for their own bill page only. */
export async function proposalsForRetailer(shopId: number) {
  const pool = getPool();
  await expireStale(pool, "shop_id=$1", [shopId]);
  return (await pool.query(
    `SELECT p.id, p.invoice_id, i.number AS invoice_number, p.amount, p.promised_date::text AS promised_date,
            p.proposed_by, p.retailer_said_yes, p.channel, p.created_at
     FROM commitment_proposals p JOIN invoices i ON i.id=p.invoice_id
     WHERE p.shop_id=$1 AND p.status='awaiting_retailer' ORDER BY p.id DESC`, [shopId])).rows as {
    id: number; invoice_id: number; invoice_number: string; amount: number; promised_date: string;
    proposed_by: string; retailer_said_yes: boolean; channel: string; created_at: string }[];
}

// ---------------------------------------------------------------------------
// Two-way commitments: what the DISTRIBUTOR has undertaken to do.
// ---------------------------------------------------------------------------
export const DISTRIBUTOR_COMMITMENT_KINDS = {
  corrected_invoice: "Send a corrected invoice",
  credit_note: "Issue a credit note",
  replace_goods: "Replace damaged or missing goods",
  collect_returns: "Collect returned goods",
  call_back: "Call the retailer back",
  visit: "Visit the shop",
  statement: "Send an account statement",
  other: "Other",
} as const;
export type DistributorCommitmentKind = keyof typeof DISTRIBUTOR_COMMITMENT_KINDS;

/** Work can go to an active colleague who uses the dashboard; an SR signs in
 *  to /sr and would never see it. */
export const NOT_ON_DASHBOARD = "Choose someone who works on the dashboard. An SR uses the field page and would not see this.";
async function assigneeRefusal(c: PoolClient, tenant: number, userId: number): Promise<Result | null> {
  const user = (await c.query("SELECT role FROM users WHERE id=$1 AND distributor_id=$2 AND active::int=1", [userId, tenant])).rows[0];
  if (!user) return { status: 404, error: "That person is not in your workspace." };
  return user.role === "sr" ? { status: 400, error: NOT_ON_DASHBOARD } : null;
}

export async function createDistributorCommitment(tenant: number, actor: number, b: {
  shopId: number; invoiceId?: number | null; disputeId?: number | null; kind: string; description: string;
  dueDate: string; assignedTo?: number | null; visibleToRetailer?: boolean; key?: string;
}): Promise<Result> {
  if (!(b.kind in DISTRIBUTOR_COMMITMENT_KINDS)) return { status: 400, error: "Choose what the distributor will do." };
  const description = String(b.description ?? "").trim();
  if (description.length < 3 || description.length > 300) return { status: 400, error: "Describe the commitment in 3–300 characters." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.dueDate ?? "") || isNaN(Date.parse(b.dueDate + "T00:00:00Z")) ||
      new Date(b.dueDate + "T00:00:00Z").toISOString().slice(0, 10) !== b.dueDate) return { status: 400, error: "Enter a real due date (yyyy-mm-dd)." };
  if (b.key !== undefined && !UUID.test(b.key)) return { status: 400, error: "Invalid request key." };
  return withTx(async (c) => {
    if (b.key) {
      const prior = (await c.query("SELECT id FROM distributor_commitments WHERE distributor_id=$1 AND created_by=$2 AND request_key=$3",
        [tenant, actor, b.key])).rows[0];
      if (prior) return { status: 200, duplicate: true, id: prior.id };
    }
    const shop = (await c.query("SELECT id FROM shops WHERE id=$1 AND distributor_id=$2", [b.shopId, tenant])).rows[0];
    if (!shop) return { status: 404, error: "shop not found" };
    if (b.invoiceId && !(await c.query("SELECT 1 FROM invoices WHERE id=$1 AND shop_id=$2", [b.invoiceId, b.shopId])).rowCount)
      return { status: 404, error: "That invoice is not this shop's." };
    if (b.disputeId && !(await c.query("SELECT 1 FROM disputes d JOIN invoices i ON i.id=d.invoice_id WHERE d.id=$1 AND i.shop_id=$2", [b.disputeId, b.shopId])).rowCount)
      return { status: 404, error: "That dispute is not this shop's." };
    const no = b.assignedTo && await assigneeRefusal(c, tenant, b.assignedTo);
    if (no) return no;
    const row = (await c.query(
      `INSERT INTO distributor_commitments(distributor_id, shop_id, invoice_id, dispute_id, kind, description, due_date, assigned_to,
         visible_to_retailer, created_by, request_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [tenant, b.shopId, b.invoiceId ?? null, b.disputeId ?? null, b.kind, description, b.dueDate, b.assignedTo ?? null,
        b.visibleToRetailer !== false, actor, b.key ?? null])).rows[0];
    await c.query("INSERT INTO distributor_commitment_events(commitment_id, actor_id, event, detail) VALUES ($1,$2,'created',$3)",
      [row.id, actor, `${b.kind} due ${b.dueDate}`]);
    return { status: 201, id: Number(row.id) };
  });
}

export async function updateDistributorCommitment(tenant: number, actor: number, id: number, b: {
  action: "done" | "cancel" | "assign" | "reschedule"; note?: string; assignedTo?: number | null; dueDate?: string;
}): Promise<Result> {
  return withTx(async (c) => {
    const row = (await c.query("SELECT * FROM distributor_commitments WHERE id=$1 AND distributor_id=$2 FOR UPDATE", [id, tenant])).rows[0];
    if (!row) return { status: 404, error: "commitment not found" };
    if (row.status !== "open") return { status: 409, error: "This commitment is already closed." };
    const note = String(b.note ?? "").trim().slice(0, 300);
    if (b.action === "done" || b.action === "cancel") {
      if (b.action === "cancel" && note.length < 4) return { status: 400, error: "Say why it is cancelled." };
      await c.query("UPDATE distributor_commitments SET status=$2, closed_by=$3, closed_at=now(), close_note=$4 WHERE id=$1",
        [id, b.action === "done" ? "done" : "cancelled", actor, note]);
      await c.query("INSERT INTO distributor_commitment_events(commitment_id, actor_id, event, detail) VALUES ($1,$2,$3,$4)",
        [id, actor, b.action === "done" ? "done" : "cancelled", note]);
      return { status: 200, state: b.action === "done" ? "done" : "cancelled" };
    }
    if (b.action === "assign") {
      const no = b.assignedTo && await assigneeRefusal(c, tenant, b.assignedTo);
      if (no) return no;
      await c.query("UPDATE distributor_commitments SET assigned_to=$2 WHERE id=$1", [id, b.assignedTo ?? null]);
      await c.query("INSERT INTO distributor_commitment_events(commitment_id, actor_id, event, detail) VALUES ($1,$2,'assigned',$3)",
        [id, actor, String(b.assignedTo ?? "nobody")]);
      return { status: 200 };
    }
    if (b.action === "reschedule") {
      // v0.28.0 (F12): a real date, as on create — 2026-02-31 reached Postgres and became a 500.
      if (!isRealCalendarDate(b.dueDate ?? "")) return { status: 400, error: "Enter a real new date (yyyy-mm-dd)." };
      if (note.length < 4) return { status: 400, error: "Say why the date moved." };
      await c.query("UPDATE distributor_commitments SET due_date=$2 WHERE id=$1", [id, b.dueDate]);
      await c.query("INSERT INTO distributor_commitment_events(commitment_id, actor_id, event, detail) VALUES ($1,$2,'rescheduled',$3)",
        [id, actor, `${String(row.due_date instanceof Date ? row.due_date.toISOString().slice(0, 10) : row.due_date)} → ${b.dueDate}: ${note}`]);
      return { status: 200 };
    }
    return { status: 400, error: "Unknown action." };
  });
}

export interface DistributorCommitmentRow {
  id: number; shop_id: number; shop_name: string; invoice_id: number | null; invoice_number: string | null; dispute_id: number | null;
  kind: string; description: string; due_date: string; assigned_to: number | null; assigned_name: string | null; status: string;
  visible_to_retailer: boolean; created_by_name: string; created_at: string; closed_at: string | null; close_note: string; overdue: boolean;
}

export async function listDistributorCommitments(tenant: number, opts: { shopId?: number; open?: boolean; assignedTo?: number; limit?: number } = {}): Promise<DistributorCommitmentRow[]> {
  const args: unknown[] = [tenant];
  let where = "c.distributor_id=$1";
  if (opts.shopId) { args.push(opts.shopId); where += ` AND c.shop_id=$${args.length}`; }
  if (opts.open) where += " AND c.status='open'";
  if (opts.assignedTo) { args.push(opts.assignedTo); where += ` AND c.assigned_to=$${args.length}`; }
  args.push(Math.min(500, opts.limit ?? 200));
  return (await getPool().query(
    `SELECT c.id, c.shop_id, s.name AS shop_name, c.invoice_id, i.number AS invoice_number, c.dispute_id, c.kind, c.description,
            c.due_date::text AS due_date, c.assigned_to, a.username AS assigned_name, c.status, c.visible_to_retailer,
            u.username AS created_by_name, c.created_at, c.closed_at, c.close_note,
            (c.status='open' AND c.due_date < (now() AT TIME ZONE 'Asia/Dhaka')::date) AS overdue
     FROM distributor_commitments c JOIN shops s ON s.id=c.shop_id LEFT JOIN invoices i ON i.id=c.invoice_id
     LEFT JOIN users a ON a.id=c.assigned_to JOIN users u ON u.id=c.created_by
     WHERE ${where} ORDER BY (c.status='open') DESC, c.due_date, c.id LIMIT $${args.length}`, args)).rows;
}

/** What the distributor has committed to, as the retailer may see it. */
export async function distributorCommitmentsForRetailer(shopId: number) {
  return (await getPool().query(
    `SELECT c.id, c.kind, c.description, c.due_date::text AS due_date, c.status, i.number AS invoice_number, c.closed_at
     FROM distributor_commitments c LEFT JOIN invoices i ON i.id=c.invoice_id
     WHERE c.shop_id=$1 AND c.visible_to_retailer AND (c.status='open' OR c.closed_at > now() - interval '30 days')
     ORDER BY (c.status='open') DESC, c.due_date`, [shopId])).rows as {
    id: number; kind: string; description: string; due_date: string; status: string; invoice_number: string | null; closed_at: string | null }[];
}
