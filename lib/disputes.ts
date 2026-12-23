// v0.24.0 — the dispute workflow: assignment, evidence, review, decision.
// A person decides every dispute (owner or accountant; the assigned
// reviewer or the owner when one is assigned). Decisions are permanent
// (dispute_decisions, 0031) and every step is an event (dispute_events).
// A decision never moves money: when the retailer is right and a
// correction amount is entered, the decision auto-creates the credit
// note for that amount in 'submitted' (pending approval) and links it —
// staff then approve or reject it in Credit notes, and only approval
// changes the balance. A reviewer may instead link a note they already
// prepared; either way the note follows its own approval workflow.
import { getPool, withTx, resolveDispute, createAdjustment, DISPUTE_CATEGORY_LABEL, type DisputeCategory } from "./db.ts";
import { formatTaka } from "./format.ts";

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
/** Whole-request cap for an evidence upload (photo + form overhead).
 *  Enforced on the bytes actually read, not the declared
 *  Content-Length, which a client may omit or understate. */
export const EVIDENCE_MAX_BODY_BYTES = EVIDENCE_MAX_BYTES + 64 * 1024;
/** Per-dispute caps, so evidence storage per case is bounded. */
export const EVIDENCE_MAX_ITEMS = 50;
export const EVIDENCE_MAX_PHOTOS = 10;

/** Read a request body with a hard byte cap, streaming: returns the
 *  bytes, or null when the body exceeds maxBytes (the stream is
 *  cancelled rather than buffered whole). */
export async function readCappedBody(req: Request, maxBytes: number = EVIDENCE_MAX_BODY_BYTES): Promise<Buffer | null> {
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > maxBytes) return null;
  const reader = req.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) { await reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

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
    const counts = (await c.query(
      "SELECT count(*)::int AS items, count(image)::int AS photos FROM dispute_evidence WHERE dispute_id=$1",
      [disputeId])).rows[0];
    if (counts.items >= EVIDENCE_MAX_ITEMS)
      return { status: 409, error: `This dispute already has ${EVIDENCE_MAX_ITEMS} evidence items — the maximum.` };
    if (type && counts.photos >= EVIDENCE_MAX_PHOTOS)
      return { status: 409, error: `This dispute already has ${EVIDENCE_MAX_PHOTOS} photos — the maximum. Add a note instead.` };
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
  b: { outcome: string; reason: string; adjustmentId?: number | null; correctionAmount?: number | null }): Promise<Result> {
  if (!canDecideDisputes(actor.role)) return { status: 403, error: "Only the owner or an accountant decides disputes." };
  if (!(b.outcome in DISPUTE_OUTCOMES)) return { status: 400, error: "Choose the decision." };
  // "Withdrawn by the retailer" records the retailer's own act. Staff
  // deciding a case cannot assert it — with no retailer withdrawal on
  // record, the honest outcomes are upheld / partly / not upheld.
  if (b.outcome === "withdrawn")
    return { status: 403, error: "Only the retailer can withdraw their dispute — staff cannot record a withdrawal for them. Decide the case instead." };
  const reason = String(b.reason ?? "").trim();
  if (reason.length < 8 || reason.length > 500) return { status: 400, error: "Explain the decision in 8–500 characters — the retailer can see it." };
  const correction = b.correctionAmount ?? null;
  if (correction !== null && (!Number.isInteger(correction) || correction <= 0))
    return { status: 400, error: "Enter the correction amount in whole taka, above 0 — or leave it empty." };
  if (correction !== null && b.outcome === "not_upheld")
    return { status: 400, error: "A correction amount only fits a decision where the retailer is right or partly right." };
  const d = (await getPool().query(
    `SELECT d.id, d.reference, d.invoice_id, d.status, d.assigned_to, d.disputed_amount,
            greatest(f.accounting_remainder - coalesce(f.written_off,0), 0)::int AS remaining
       FROM disputes d JOIN invoices i ON i.id=d.invoice_id
       JOIN invoice_financial_state f ON f.id=i.id
     WHERE d.id=$1 AND i.distributor_id=$2`, [disputeId, tenant])).rows[0];
  if (!d) return { status: 404, error: "dispute not found" };
  if (d.status !== "OPEN") return { status: 409, error: "This dispute is already decided." };
  if (d.assigned_to && d.assigned_to !== actor.id && actor.role !== "admin")
    return { status: 403, error: "This dispute is assigned to another reviewer." };
  const correctionCap = Math.min(Number(d.remaining), d.disputed_amount ? Number(d.disputed_amount) : Number(d.remaining));
  if (correction !== null && correction > correctionCap)
    return { status: 400, error: `The correction cannot be more than the ${formatTaka(correctionCap)} in dispute on this bill.` };
  if (b.adjustmentId) {
    const adj = (await getPool().query(
      "SELECT status, amount FROM invoice_adjustments WHERE id=$1 AND invoice_id=$2 AND distributor_id=$3", [b.adjustmentId, d.invoice_id, tenant])).rows[0];
    if (!adj) return { status: 404, error: "That credit note is not on this invoice." };
    if (!["submitted", "approved"].includes(adj.status)) return { status: 409, error: "Link a credit note that is submitted or approved." };
    if (correction !== null && Number(adj.amount) !== correction)
      return { status: 400, error: `The linked credit note is ${formatTaka(Number(adj.amount))}, not the ${formatTaka(correction)} correction entered. Make them match, or unlink the note.` };
  }
  // Correction with no note linked yet: create the pending credit
  // note NOW, before the decision is recorded, so the decision can
  // link it. The idempotency key is the dispute itself — a retried or
  // repeated decide (including a retry after the invoice changed
  // mid-decision) reuses the same note instead of minting a second
  // one, and a re-decide of an already-decided dispute is refused
  // above before anything is created. If the note cannot be created
  // (e.g. more than can be credited right now), the dispute stays
  // open and undecided so staff can fix and retry.
  let adjustmentId = b.adjustmentId ?? null;
  let creditNote: { id: number; reference: string; status: string } | null = null;
  if (correction !== null && !adjustmentId) {
    // One live note per dispute: the first attempt uses the dispute's
    // own key. If that note was since rejected/withdrawn (staff turned
    // it down while the dispute was still open), a fresh pending note
    // is minted under a generation key chained to the dead note —
    // still exactly one pending note, never a duplicate pair.
    let key = `dispute-correction:${disputeId}`;
    for (let attempt = 0; attempt < 5 && !creditNote; attempt++) {
      const makeNote = () => createAdjustment({
        distributorId: tenant, actor, invoiceId: Number(d.invoice_id), category: "other",
        description: `Dispute correction ${d.reference ?? `#${disputeId}`}`,
        quantity: null, amount: correction, reason, supportingRef: `dispute:${disputeId}`,
        idempotencyKey: key, submit: true,
      });
      const created = await makeNote().catch(async (e) => {
        // A concurrent decide of the same dispute can win the insert
        // between our check and ours; the unique key then rejects this
        // attempt — re-read through the same idempotent path, which
        // returns the winner's note instead of a duplicate.
        if ((e as { code?: string })?.code !== "23505") throw e;
        return makeNote();
      });
      if (created.status >= 400) {
        const err = String(created.body.error ?? "The credit note could not be created.");
        return { status: created.status, error: /request key/.test(err)
          ? "A credit note for a different correction amount already exists for this dispute — approve or reject it in Credit notes first, then decide."
          : err };
      }
      const adj = created.body.adjustment as { id: number; reference: string; status: string };
      if (adj.status === "submitted" || adj.status === "approved") {
        adjustmentId = Number(adj.id);
        creditNote = { id: adjustmentId, reference: adj.reference, status: adj.status };
      } else {
        key = `dispute-correction:${disputeId}:after:${adj.id}`;
      }
    }
    if (!creditNote) return { status: 409, error: "The credit note for this correction could not be prepared. Refresh and check Credit notes." };
  }
  const status = await resolveDispute(Number(d.invoice_id),
    `${DISPUTE_OUTCOMES[b.outcome as DisputeOutcome]}.${correction !== null ? ` Correction: ${formatTaka(correction)} to be credited.` : ""} ${reason}`, undefined,
    { actor: actor.id, tenant, outcome: b.outcome, adjustmentId });
  if (!status) return { status: 409, error: "The invoice changed. Refresh and check the dispute." };
  return { status: 200, invoiceStatus: status, outcome: b.outcome, correctionAmount: correction, adjustmentId, creditNote,
    message: creditNote
      ? creditNote.status === "approved"
        ? `Decision recorded. Credit note ${creditNote.reference} (${formatTaka(correction!)}) is already approved, so the balance is already corrected.`
        : `Decision recorded. Credit note ${creditNote.reference} (${formatTaka(correction!)}) is pending approval in Credit notes — the balance changes only once it is approved.`
      : "Decision recorded." };
}

export interface DisputeDetail {
  id: number; reference: string; invoice_id: number; invoice_number: string; shop_id: number; shop_name: string; category: string;
  category_label: string; reason: string; status: string; disputed_amount: number | null; remaining: number; reported_cash: number; assigned_to: number | null;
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
  // v0.28.0 (AUTH-11): an id of 0 is a wrong id, not "no filter". Callers
  // validate first; NaN would be a database error here.
  if (opts.disputeId !== undefined) { args.push(opts.disputeId); where += ` AND d.id=$${args.length}`; }
  if (opts.open) where += " AND d.status='OPEN'";
  if (opts.decided) where += " AND d.status<>'OPEN'";
  args.push(Math.min(500, opts.limit ?? 200));
  args.push(Math.max(0, opts.offset ?? 0));
  const pool = getPool();
  const rows = (await pool.query(
    `SELECT d.id, d.reference, d.invoice_id, i.number AS invoice_number, i.shop_id, s.name AS shop_name, d.category, d.reason, d.status,
            d.disputed_amount, greatest(f.accounting_remainder - coalesce(f.written_off,0), 0)::int AS remaining, f.pending_declarations::int AS reported_cash, d.assigned_to,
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
    // Frozen at opening (2026-12-21 E2E): the disputed amount never
    // drifts when cash/credit later moves the balance; `remaining`
    // beside it says what is still outstanding.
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
