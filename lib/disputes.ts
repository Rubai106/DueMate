// v0.24.0 — the dispute workflow: assignment, evidence, review, decision.
// A person decides every dispute (owner or accountant; the assigned
// reviewer or the owner when one is assigned). Decisions are permanent
// (dispute_decisions, 0031) and every step is an event (dispute_events).
// A decision never moves money: when the retailer is right, the reviewer
// links the credit note that corrects the balance, which follows its own
// approval workflow.
import { getPool, withTx, resolveDispute, DISPUTE_CATEGORY_LABEL, type DisputeCategory } from "./db.ts";

type Result = { status: number; error?: string; [k: string]: unknown };
export const DISPUTE_OUTCOMES = {
  upheld: "Retailer is right — balance to be corrected",
  partly_upheld: "Partly right — part of the balance to be corrected",
  not_upheld: "Balance stands — explained to the retailer",
  withdrawn: "Withdrawn by the retailer",
} as const;
export type DisputeOutcome = keyof typeof DISPUTE_OUTCOMES;
export const canDecideDisputes = (role: string) => role === "admin" || role === "accountant";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** Sniff the real type from the bytes; the declared type is never trusted. */
export function evidenceImageType(buf: Buffer): "image/png" | "image/jpeg" | null {
  if (buf.length >= 8 && PNG.every((b, i) => buf[i] === b)) return "image/png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  return null;
}
export const EVIDENCE_MAX_BYTES = 2 * 1024 * 1024;

export async function assignDispute(tenant: number, actor: { id: number; role: string }, disputeId: number, userId: number | null): Promise<Result> {
  if (!canDecideDisputes(actor.role)) return { status: 403, error: "Only the owner or an accountant assigns disputes." };
  return withTx(async (c) => {
    const d = (await c.query(
      "SELECT d.id, d.status FROM disputes d JOIN invoices i ON i.id=d.invoice_id WHERE d.id=$1 AND i.distributor_id=$2 FOR UPDATE OF d",
      [disputeId, tenant])).rows[0];
    if (!d) return { status: 404, error: "dispute not found" };
    if (d.status !== "OPEN") return { status: 409, error: "This dispute is already decided." };
    let name = "nobody";
    if (userId !== null) {
      const u = (await c.query("SELECT username, role FROM users WHERE id=$1 AND distributor_id=$2 AND active::int=1", [userId, tenant])).rows[0];
      if (!u) return { status: 404, error: "That person is not in your workspace." };
      if (!canDecideDisputes(u.role)) return { status: 400, error: "Assign the owner or an accountant — they decide disputes." };
      name = u.username;
    }
    await c.query("UPDATE disputes SET assigned_to=$2 WHERE id=$1", [disputeId, userId]);
    await c.query("INSERT INTO dispute_events(dispute_id, actor, event, detail) VALUES ($1,$2,'assigned',$3)", [disputeId, "staff:" + actor.id, name]);
    return { status: 200, assignedTo: userId };
  });
}

/** Evidence from staff (tenant) or from the retailer (their own shop). */
export async function addDisputeEvidence(scope: { tenant: number; actor: string } | { shopId: number },
  disputeId: number, note: string, image?: Buffer | null): Promise<Result> {
  const clean = String(note ?? "").trim().slice(0, 500);
  let type: "image/png" | "image/jpeg" | null = null;
  if (image && image.length) {
    if (image.length > EVIDENCE_MAX_BYTES) return { status: 413, error: "The photo is larger than 2 MB." };
    type = evidenceImageType(image);
    if (!type) return { status: 415, error: "Upload a PNG or JPEG photo." };
  }
  if (!type && clean.length < 4) return { status: 400, error: "Describe the evidence in at least 4 characters, or add a photo." };
  return withTx(async (c) => {
    const d = (await c.query(
      `SELECT d.id, d.status FROM disputes d JOIN invoices i ON i.id=d.invoice_id
       WHERE d.id=$1 AND ${"tenant" in scope ? "i.distributor_id=$2" : "i.shop_id=$2"} FOR UPDATE OF d`,
      [disputeId, "tenant" in scope ? scope.tenant : scope.shopId])).rows[0];
    if (!d) return { status: 404, error: "dispute not found" };
    if (d.status !== "OPEN") return { status: 409, error: "This dispute is decided. Open a new dispute to add more." };
    const by = "tenant" in scope ? scope.actor : "retailer";
    const row = (await c.query(
      "INSERT INTO dispute_evidence(dispute_id, added_by, note, image, image_type) VALUES ($1,$2,$3,$4,$5) RETURNING id",
      [disputeId, by, clean, type ? image : null, type])).rows[0];
    await c.query("INSERT INTO dispute_events(dispute_id, actor, event, detail) VALUES ($1,$2,'evidence',$3)",
      [disputeId, by, `${type ? "photo" : "note"}${clean ? ": " + clean.slice(0, 160) : ""}`]);
    return { status: 201, evidenceId: Number(row.id) };
  });
}

export async function decideDispute(tenant: number, actor: { id: number; role: string }, disputeId: number,
  b: { outcome: string; reason: string; adjustmentId?: number | null }): Promise<Result> {
  if (!canDecideDisputes(actor.role)) return { status: 403, error: "Only the owner or an accountant decides disputes." };
  if (!(b.outcome in DISPUTE_OUTCOMES)) return { status: 400, error: "Choose the decision." };
  const reason = String(b.reason ?? "").trim();
  if (reason.length < 8 || reason.length > 500) return { status: 400, error: "Explain the decision in 8–500 characters — the retailer can see it." };
  const d = (await getPool().query(
    `SELECT d.id, d.invoice_id, d.status, d.assigned_to FROM disputes d JOIN invoices i ON i.id=d.invoice_id
     WHERE d.id=$1 AND i.distributor_id=$2`, [disputeId, tenant])).rows[0];
  if (!d) return { status: 404, error: "dispute not found" };
  if (d.status !== "OPEN") return { status: 409, error: "This dispute is already decided." };
  if (d.assigned_to && d.assigned_to !== actor.id && actor.role !== "admin")
    return { status: 403, error: "This dispute is assigned to another reviewer." };
  if (b.adjustmentId) {
    const adj = (await getPool().query(
      "SELECT status FROM invoice_adjustments WHERE id=$1 AND invoice_id=$2 AND distributor_id=$3", [b.adjustmentId, d.invoice_id, tenant])).rows[0];
    if (!adj) return { status: 404, error: "That credit note is not on this invoice." };
    if (!["submitted", "approved"].includes(adj.status)) return { status: 409, error: "Link a credit note that is submitted or approved." };
  }
  const status = await resolveDispute(Number(d.invoice_id), `${DISPUTE_OUTCOMES[b.outcome as DisputeOutcome]}. ${reason}`, undefined,
    { actor: actor.id, tenant, outcome: b.outcome, adjustmentId: b.adjustmentId ?? null });
  if (!status) return { status: 409, error: "The invoice changed. Refresh and check the dispute." };
  return { status: 200, invoiceStatus: status, outcome: b.outcome };
}

export interface DisputeDetail {
  id: number; reference: string; invoice_id: number; invoice_number: string; shop_id: number; shop_name: string; category: string;
  category_label: string; reason: string; status: string; disputed_amount: number | null; remaining: number; assigned_to: number | null;
  assigned_name: string | null; opened_by: string; reopens_id: number | null; reopens_reference: string | null; created_at: string; resolved_at: string | null;
  events: { actor: string; event: string; detail: string; created_at: string }[];
  evidence: { id: number; added_by: string; note: string; has_image: boolean; created_at: string }[];
  decision: { outcome: string | null; decision: string; resulting_status: string; remaining: number; actor: string; decided_at: string; adjustment_id: number | null } | null;
}

export async function disputeDetails(tenant: number, opts: { invoiceId?: number; shopId?: number; disputeId?: number; open?: boolean;
  decided?: boolean; oldestFirst?: boolean; limit?: number; offset?: number } = {}): Promise<DisputeDetail[]> {
  const args: unknown[] = [tenant];
  let where = "i.distributor_id=$1";
  if (opts.invoiceId) { args.push(opts.invoiceId); where += ` AND d.invoice_id=$${args.length}`; }
  if (opts.shopId) { args.push(opts.shopId); where += ` AND i.shop_id=$${args.length}`; }
  if (opts.disputeId) { args.push(opts.disputeId); where += ` AND d.id=$${args.length}`; }
  if (opts.open) where += " AND d.status='OPEN'";
  if (opts.decided) where += " AND d.status<>'OPEN'";
  args.push(Math.min(500, opts.limit ?? 200));
  args.push(Math.max(0, opts.offset ?? 0));
  const pool = getPool();
  const rows = (await pool.query(
    `SELECT d.id, d.reference, d.invoice_id, i.number AS invoice_number, i.shop_id, s.name AS shop_name, d.category, d.reason, d.status,
            d.disputed_amount, greatest(f.amount - f.allocated_total - f.credited_total, 0)::int AS remaining, d.assigned_to,
            a.username AS assigned_name, d.opened_by, d.reopens_id, r.reference AS reopens_reference, d.created_at, d.resolved_at
     FROM disputes d JOIN invoices i ON i.id=d.invoice_id JOIN shops s ON s.id=i.shop_id
     JOIN invoice_financial_state f ON f.id=i.id LEFT JOIN users a ON a.id=d.assigned_to LEFT JOIN disputes r ON r.id=d.reopens_id
     WHERE ${where} ORDER BY (d.status='OPEN') DESC, ${opts.oldestFirst ? "d.id" : "d.id DESC"} LIMIT $${args.length - 1} OFFSET $${args.length}`, args)).rows;
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [events, evidence, decisions] = await Promise.all([
    pool.query("SELECT dispute_id, actor, event, detail, created_at FROM dispute_events WHERE dispute_id=ANY($1::int[]) ORDER BY id", [ids]),
    pool.query("SELECT id, dispute_id, added_by, note, image IS NOT NULL AS has_image, created_at FROM dispute_evidence WHERE dispute_id=ANY($1::int[]) ORDER BY id", [ids]),
    pool.query(`SELECT x.dispute_id, x.outcome, x.decision, x.resulting_status, x.remaining, u.username AS actor, x.decided_at, x.adjustment_id
                FROM dispute_decisions x JOIN users u ON u.id=x.actor_id WHERE x.dispute_id=ANY($1::int[])`, [ids]),
  ]);
  return rows.map((r) => ({
    ...r,
    category_label: DISPUTE_CATEGORY_LABEL[r.category as DisputeCategory] ?? r.category,
    disputed_amount: r.disputed_amount === null ? null : Number(r.disputed_amount),
    events: events.rows.filter((e) => e.dispute_id === r.id),
    evidence: evidence.rows.filter((e) => e.dispute_id === r.id),
    decision: decisions.rows.find((x) => x.dispute_id === r.id) ?? null,
  }));
}

export async function evidenceImage(scope: { tenant: number } | { shopId: number }, evidenceId: number) {
  return (await getPool().query(
    `SELECT e.image, e.image_type FROM dispute_evidence e JOIN disputes d ON d.id=e.dispute_id JOIN invoices i ON i.id=d.invoice_id
     WHERE e.id=$1 AND e.image IS NOT NULL AND ${"tenant" in scope ? "i.distributor_id=$2" : "i.shop_id=$2"}`,
    [evidenceId, "tenant" in scope ? scope.tenant : scope.shopId])).rows[0] as { image: Buffer; image_type: string } | undefined;
}
