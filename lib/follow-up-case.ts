// v0.25.0 — everything staff need before contacting a retailer about one
// invoice, and every reason they may not, named separately with what to do
// instead. Read-only; tenant-scoped (another workspace's invoice → null).
import { getPool } from "./db.ts";
import { consentKind, NO_CONTACT_SQL, type ConsentRecord } from "./consent.ts";
import { dhakaDateOf } from "./dates.ts";
import { isUsableBDPhone, canonicaliseBDPhone } from "./phones.ts";
import { bookkeepingGate } from "./workspace.ts";
import { formatTaka } from "./format.ts";
import { policyStatesForInvoices } from "./intelligence-db.ts";

export type BlockKey = "workspace" | "no_phone" | "withdrawn" | "no_permission" | "disputed" | "held" | "pending_check" | "policy" | "scheduled";

export interface Block {
  key: BlockKey;
  title: string;
  detail: string;
  /** What to do instead, with a link when there is a place to do it. */
  action?: { text: string; href?: string };
  /** true = calling is not allowed; false = a caution only. */
  blocksCall: boolean;
  /** true = no money may be asked for on this bill. */
  blocksCollection: boolean;
}

export interface FollowUpCase {
  shop: { id: number; name: string; phone: string; usablePhone: string | null; preferredContact: string | null; contactNote: string | null };
  invoice: { id: number; number: string; amount: number; dueDate: string; remaining: number; status: string; version: number; daysOverdue: number;
    pendingCash: number; pendingCredits: number };
  shopOwed: number;
  dispute: { id: number; reference: string; amount: number | null; category: string } | null;
  consent: "retailer" | "attested" | "demo" | "withdrawn" | "switched-off" | "never" | "incomplete";
  lastCommitment: { amount: number; date: string; status: string } | null;
  openProposal: { id: number; amount: number; date: string; retailerSaidYes: boolean; createdAt: string } | null;
  lastFollowUp: { result: string; day: string; reviewOn: string | null; channel: string | null } | null;
  blocks: Block[];
  canCall: boolean;
  canCollect: boolean;
}

const n = (v: unknown) => Number(v ?? 0);
const iso = (v: unknown) => (v ? new Date(String(v)).toISOString() : null);

export async function loadFollowUpCase(tenant: number, invoiceId: number, todayISO: string, demoDataset: boolean): Promise<FollowUpCase | null> {
  const pool = getPool();
  const inv = (await pool.query(
    `SELECT f.id, f.number, f.amount, f.due_date::text AS due_date, f.status, f.balance_version,
            greatest(f.accounting_remainder,0) AS remaining, f.pending_declarations, f.pending_adjustments,
            greatest($3::date - f.due_date, 0) AS days_overdue,
            EXISTS (SELECT 1 FROM escalations e WHERE e.invoice_id = f.id AND e.status = 'OPEN') AS human_help,
            s.id AS shop_id, s.name, s.phone, s.preferred_contact, s.contact_note
       FROM invoice_financial_state f JOIN shops s ON s.id = f.shop_id
      WHERE f.id = $1 AND s.distributor_id = $2`, [invoiceId, tenant, todayISO])).rows[0];
  if (!inv) return null;
  const shopId = n(inv.shop_id);
  const [perm, dispute, promise, proposal, last, owed, gate] = await Promise.all([
    pool.query(`SELECT p.*, ${NO_CONTACT_SQL} AS no_contact FROM shop_permissions p WHERE p.shop_id=$1`, [shopId]),
    pool.query("SELECT id, reference, disputed_amount, category FROM disputes WHERE invoice_id=$1 AND status='OPEN' ORDER BY id DESC LIMIT 1", [invoiceId]),
    pool.query(`SELECT p.amount, p.promised_date::text AS d, p.status FROM promises p JOIN invoices i ON i.id=p.invoice_id
                 WHERE i.shop_id=$1 ORDER BY p.id DESC LIMIT 1`, [shopId]),
    pool.query(`SELECT id, amount, promised_date::text AS d, retailer_said_yes, created_at FROM commitment_proposals
                 WHERE invoice_id=$1 AND status='awaiting_retailer' AND promised_date >= $2::date ORDER BY id DESC LIMIT 1`, [invoiceId, todayISO]),
    pool.query(`SELECT result, (created_at AT TIME ZONE 'Asia/Dhaka')::date::text AS day, review_on::text AS review_on, channel
                 FROM follow_up_reviews WHERE invoice_id=$1 AND distributor_id=$2 ORDER BY id DESC LIMIT 1`, [invoiceId, tenant]),
    pool.query(`SELECT coalesce(sum(CASE WHEN status='SETTLED' THEN 0 ELSE greatest(accounting_remainder,0) END),0) AS owed
                 FROM invoice_financial_state WHERE shop_id=$1`, [shopId]),
    bookkeepingGate(tenant),
  ]);
  // The workspace's collection policy (quiet hours, attempts per week,
  // holds) — the same verdict the retailer-link and SR routes enforce.
  const policy = (await policyStatesForInvoices(tenant, [{ invoiceId, shopId }]).catch(() => new Map())).get(invoiceId);
  const p = perm.rows[0];
  const rec: ConsentRecord | null = p ? { calls_allowed: p.calls_allowed ? 1 : 0, channel: String(p.channel), scope: p.scope,
    consent_version: p.consent_version, withdrawn_at: iso(p.withdrawn_at), consent_granted_at: iso(p.consent_granted_at) } : null;
  const kind = consentKind(rec);
  const consent: FollowUpCase["consent"] =
    kind === "retailer" || kind === "attested" ? kind
    : kind === "demo" ? (demoDataset ? "demo" : "incomplete")
    : !rec ? "never"
    : p.no_contact === true ? "withdrawn" // v0.28.0 (F13): one no-contact rule everywhere
    : rec.channel === "contact-change" ? "never" // v0.26.0: phone corrected — needs a new grant, not an opt-out
    : rec.withdrawn_at || rec.calls_allowed !== 1 ? "switched-off"
    : "incomplete";
  const usable = isUsableBDPhone(inv.phone) ? canonicaliseBDPhone(inv.phone) : null;
  const d = dispute.rows[0];
  const lf = last.rows[0];
  const blocks: Block[] = [];
  if (!gate.ok) blocks.push({ key: "workspace", title: "Workspace restricted", detail: gate.error ?? "This workspace cannot record changes right now.",
    action: { text: "The owner should contact DueMate support. You can still record a retailer's request to stop contact." }, blocksCall: true, blocksCollection: true });
  if (consent === "withdrawn") blocks.push({ key: "withdrawn", title: "The retailer asked not to be contacted",
    detail: `They withdrew permission${rec?.withdrawn_at ? " on " + dhakaDateOf(rec.withdrawn_at) : ""}. Do not call or visit to ask about money.`,
    action: { text: "Only record a conversation if the retailer contacts you. They can grant permission again on their bill link." }, blocksCall: true, blocksCollection: false });
  if (!usable) blocks.push({ key: "no_phone", title: inv.phone ? "Invalid phone number" : "No phone number",
    detail: inv.phone ? `“${inv.phone}” is not a valid Bangladeshi mobile number.` : "No phone number is on file.",
    action: { text: "Correct the number on the retailer's profile, or visit the shop instead.", href: `/dashboard/shops/${shopId}#contact` }, blocksCall: true, blocksCollection: false });
  if (consent !== "withdrawn" && consent !== "retailer" && consent !== "attested" && consent !== "demo") blocks.push({ key: "no_permission",
    title: "No call permission on record",
    detail: consent === "switched-off" ? "Calls were switched off for this shop by staff." : consent === "incomplete" ? "The permission on file was recorded by staff only, not given by the retailer." : "The retailer has not said you may call them about their bills.",
    action: { text: "Ask on a visit, or send their bill link where they can say yes. If they agree in person, record it on their profile.", href: `/dashboard/shops/${shopId}#contact` }, blocksCall: true, blocksCollection: false });
  if (inv.status === "DISPUTED" && d) blocks.push({ key: "disputed", title: `Disputed — ${d.reference}`,
    detail: d.disputed_amount ? `The retailer disputes ${formatTaka(n(d.disputed_amount))} of this bill. The whole bill is paused — nothing on any part of it may be asked for until a person decides.` : "The retailer disputes this bill. The whole bill is paused — nothing on it may be asked for until a person decides.",
    action: { text: "Open the dispute case", href: "/dashboard/disputes" }, blocksCall: true, blocksCollection: true });
  else if (inv.human_help) blocks.push({ key: "held", title: "With a person — collection paused",
    detail: "A person is handling this bill (human help was requested). Nobody should ask for payment on it until that is finished.",
    action: { text: "See the case on the Disputes page", href: "/dashboard/disputes" }, blocksCall: true, blocksCollection: true });
  else if (inv.status !== "OPEN" && inv.status !== "SETTLED") blocks.push({ key: "held", title: "Account on hold",
    detail: inv.status === "RETAILER_HOLD" ? "The retailer asked for a person to help. Collection is paused until it is handled."
      : inv.status === "HISTORICAL_REVIEW" ? "Old payment records for this bill are being reviewed." : "This bill is under review (delivery or payment allocation).",
    action: { text: "See the hold on the retailer's profile", href: `/dashboard/shops/${shopId}` }, blocksCall: true, blocksCollection: true });
  if (n(inv.pending_declarations) > 0 || n(inv.pending_adjustments) > 0) blocks.push({ key: "pending_check", title: "Waiting for verification",
    detail: n(inv.pending_declarations) > 0 ? `${formatTaka(n(inv.pending_declarations))} cash was reported on this bill and is not verified yet.` : "A credit note on this bill is waiting for approval.",
    action: { text: "Verify it before asking for more money", href: n(inv.pending_declarations) > 0 ? "/dashboard/settlement#verify" : "/dashboard/adjustments" }, blocksCall: true, blocksCollection: true });
  const explained = blocks.some((b) => ["withdrawn", "disputed", "held", "workspace"].includes(b.key));
  if (policy && !policy.allowed && !explained) blocks.push({ key: "policy", title: /contact hours/i.test(policy.reason) ? "Outside contact hours" : "Not now — your contact policy",
    detail: `Follow-up blocked — ${policy.reason}`,
    action: { text: `Try again: ${policy.reconsider.replace(/\.+$/, "")}.${policy.humanReview ? " Human review required before contact." : ""}` }, blocksCall: true, blocksCollection: false });
  if (lf?.review_on && lf.review_on > todayISO) blocks.push({ key: "scheduled", title: `Follow-up planned for ${lf.review_on}`,
    detail: "Avoid contacting before then unless the retailer asks.", blocksCall: false, blocksCollection: false });
  const canCall = !blocks.some((b) => b.blocksCall);
  return {
    shop: { id: shopId, name: String(inv.name), phone: String(inv.phone ?? ""), usablePhone: usable, preferredContact: inv.preferred_contact, contactNote: inv.contact_note },
    invoice: { id: n(inv.id), number: String(inv.number), amount: n(inv.amount), dueDate: String(inv.due_date), remaining: n(inv.remaining), status: String(inv.status),
      version: n(inv.balance_version), daysOverdue: n(inv.days_overdue), pendingCash: n(inv.pending_declarations), pendingCredits: n(inv.pending_adjustments) },
    shopOwed: n(owed.rows[0]?.owed),
    dispute: d ? { id: n(d.id), reference: String(d.reference), amount: d.disputed_amount === null ? null : n(d.disputed_amount), category: String(d.category) } : null,
    consent,
    lastCommitment: promise.rows[0] ? { amount: n(promise.rows[0].amount), date: String(promise.rows[0].d), status: String(promise.rows[0].status) } : null,
    openProposal: proposal.rows[0] ? { id: n(proposal.rows[0].id), amount: n(proposal.rows[0].amount), date: String(proposal.rows[0].d),
      retailerSaidYes: !!proposal.rows[0].retailer_said_yes, createdAt: String(iso(proposal.rows[0].created_at)) } : null,
    lastFollowUp: lf ? { result: String(lf.result), day: String(lf.day), reviewOn: lf.review_on ?? null, channel: lf.channel ?? null } : null,
    blocks,
    canCall,
    canCollect: !blocks.some((b) => b.blocksCollection),
  };
}
