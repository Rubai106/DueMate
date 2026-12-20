import { consentVerdict } from "@/lib/consent";
import {
  listShops, listInvoices, getPermissions, getPermissionRecords,
  isRetailerVerifiedConsent, 
  listEscalations, listUsers, openDisputeReasons,
} from "@/lib/db";
import { parseDeliveryRule } from "@/lib/rules";
import PolicyPanel from "../../PolicyPanel";
import DisputeResolveCard from "../../DisputeResolveCard";
import HumanReviewCases from "../../HumanReviewCases";
import { cardCls, Kicker, TopBar } from "../ui";
import { dashboardSession } from "../tenant";
import { disputeDetails, canDecideDisputes } from "@/lib/disputes";
import { getPool } from "@/lib/db";
import { formatTaka } from "@/lib/format";
import { inputCls } from "@/lib/ui";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Disputes: open cases first, decided cases kept on record, then the
// contact-permission / delivery-rule / human-review controls collapsed
// below (their only home; sign-out lives in the header, not here).
// v0.24.0 (measured): at 2,500 shops the page sent 6.7 MB and every open
// dispute's full history. Open disputes are paged (oldest first, 25 a
// page) and the consent panel lists shops with an open dispute plus the
// ?shop= search, at most 100 — the full list lives on each retailer profile.
const DISPUTES_PAGE = 25;
const POLICY_SHOPS = 100;
export default async function DisputesPage({ searchParams }: { searchParams?: Promise<{ page?: string; shop?: string; filter?: string }> }) {
  const sp = (await searchParams) ?? {};
  const page = Math.max(1, Number(sp.page) || 1);
  const shopQuery = (sp.shop ?? "").trim().toLowerCase().slice(0, 80);
  // TopBar chips land filtered: ?filter=assigned shows only my cases,
  // ?filter=human puts the human-review cases first. Anything else is
  // the full page.
  const filter = sp.filter === "assigned" || sp.filter === "human" ? sp.filter : null;
  // v0.11.16, tenant isolation (review P0): this distributor's rows
  // only, permissions included (scoped query, v0.23.12 scalability). The staff list for escalation assignment is
  // this distributor's active accounts only.
  const { distributorId, role, userId: meId, username: meUsername } = await dashboardSession({ userId: true });
  const shops = await listShops(distributorId);
  const invoices = await listInvoices(distributorId);

  // Default-deny (v0.11.0, Phase 2 item 2d): a shop with no permission
  // record is NOT callable, so the fallback here is false, not true.
  const permissions = await getPermissions(distributorId);
  const permissionRecords = await getPermissionRecords(distributorId);
  const disputedShopIds = new Set(invoices.filter((i) => i.status === "DISPUTED").map((i) => i.shop_id));
  const policyCandidates = shops.filter((s2) => shopQuery ? s2.name.toLowerCase().includes(shopQuery) || s2.phone.includes(shopQuery) : disputedShopIds.has(s2.id));
  const policyTotal = policyCandidates.length;
  const policyShops = await Promise.all(policyCandidates.slice(0, POLICY_SHOPS).map(async (s2) => {
    const rec = permissionRecords.get(s2.id);
    return {
      shopId: s2.id, shopName: s2.name, permission: permissions.get(s2.id) ?? false,
      // v0.22.0: parsed from the row already loaded (was one query per shop).
      deliveryRule: parseDeliveryRule(s2.delivery_rule),
      hasOpenDispute: disputedShopIds.has(s2.id),
      // Consent provenance (v0.11.16, review item 8): who granted it,
      // when, through what channel, for what scope, whether withdrawn
      // — and whether it counts as verified retailer consent, decided
      // by the canonical helper, never by the label. Looked up by
      // these scoped shop ids only, like the boolean map above.
      provenance: rec
        ? {
            verdict: consentVerdict(rec),
            grantedBy: rec.captured_by,
            grantedAt: rec.captured_at,
            channel: rec.channel,
            scope: rec.scope,
            withdrawnAt: rec.withdrawn_at,
            verifiedRetailerConsent: isRetailerVerifiedConsent(rec),
          }
        : null,
    };
  }));
  // v0.24.0 — disputes as cases: open ones first, then the 30 most
  // recently decided (decisions stay visible after a bill reopens).
  const shopsById=new Map(shops.map(s=>[s.id,s]));
  const openCount = Number((await getPool().query(
    "SELECT count(*) FROM disputes d JOIN invoices i ON i.id=d.invoice_id WHERE i.distributor_id=$1 AND d.status='OPEN'", [distributorId])).rows[0].count);
  const [openCaseRows, decidedRows] = await Promise.all([
    disputeDetails(distributorId, { open: true, oldestFirst: true, limit: filter === "assigned" ? 200 : DISPUTES_PAGE, offset: filter === "assigned" ? 0 : (page - 1) * DISPUTES_PAGE }),
    disputeDetails(distributorId, { decided: true, limit: 15 }),
  ]);
  const pages = Math.max(1, Math.ceil(openCount / DISPUTES_PAGE));
  const caseInvoiceIds = [...new Set([...openCaseRows, ...decidedRows].map((d) => d.invoice_id))];
  const adjRows = caseInvoiceIds.length ? (await getPool().query(
    "SELECT id, invoice_id, reference, amount, status FROM invoice_adjustments WHERE distributor_id=$1 AND invoice_id=ANY($2::int[]) AND status IN ('submitted','approved') ORDER BY id DESC",
    [distributorId, caseInvoiceIds])).rows : [];
  const toCase = (d: (typeof openCaseRows)[number]) => {
    const shop = shopsById.get(d.shop_id);
    return {
      id: d.id, reference: d.reference, invoiceId: d.invoice_id, shopId: d.shop_id, shopName: d.shop_name, number: d.invoice_number,
      categoryLabel: d.category_label, reason: d.reason, status: d.status, disputedAmount: d.disputed_amount, remaining: Number(d.remaining),
      assignedTo: d.assigned_to, assignedName: d.assigned_name, openedBy: d.opened_by, reopensReference: d.reopens_reference, createdAt: String(d.created_at),
      phone: shop?.phone && !permissionRecords.get(d.shop_id)?.withdrawn_at ? shop.phone : null,
      events: d.events.map((e) => ({ ...e, created_at: String(e.created_at) })),
      evidence: d.evidence.map((e) => ({ ...e, created_at: String(e.created_at) })),
      decision: d.decision ? { ...d.decision, decided_at: String(d.decision.decided_at), remaining: Number(d.decision.remaining) } : null,
      adjustments: adjRows.filter((a) => a.invoice_id === d.invoice_id).map((a) => ({ id: a.id, reference: a.reference, amount: Number(a.amount), status: a.status })),
    };
  };
  const reviewers = (await listUsers(distributorId)).filter((u) => u.active === 1 && canDecideDisputes(u.role)).map((u) => ({ id: u.id, username: u.username }));
  // v0.22.0 (performance): the escalation picker carries every disputed
  // invoice plus the 500 most overdue others — not every unsettled invoice
  // (48,000 options at 50k invoices).
  // Escalate picker: only bills that can still be handed to a person —
  // already-disputed, held/paused and human-review bills are excluded,
  // and the amount is what is still outstanding, not the face value.
  const openCases = invoices
    .filter((i) => i.status === "OPEN" && !i.human_help && Math.max(0, Number(i.accounting_remainder ?? 0)) > 0)
    .sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)))
    .slice(0, 500)
    .map((i) => ({ invoiceId: i.id, label: `${shopsById.get(i.shop_id)?.name ?? ""} · ${i.number} · ${formatTaka(Math.max(0, Number(i.accounting_remainder ?? i.amount)))} still owed` }));
  const allEscalations = await listEscalations(distributorId);
  const humanReviewCount = allEscalations.filter((e) => e.status === "OPEN").length;
  const escalationRows = allEscalations.filter((e) => e.status === "OPEN").map((e) => ({
    id: e.id, shopName: e.shop_name, invoiceNumber: e.invoice_number, summary: e.summary,
    assignee: e.assignee ?? "",
  }));
  const shownOpenCases = filter === "assigned" ? openCaseRows.filter((d) => d.assigned_to === meId) : openCaseRows;
  const shownEscalations = filter === "assigned" ? escalationRows.filter((e) => e.assignee === meUsername) : escalationRows;
  // Staff who can take an escalation (v0.11.8, gap 3): active accounts only.
  const staffNames = (await listUsers(distributorId)).filter((u) => u.active === 1).map((u) => u.username);

  return (
    <>
      <TopBar section="disputes" />

      <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
        <nav aria-label="Case filter" className="mb-4 flex flex-wrap gap-2 text-sm">
          {([["All cases", "/dashboard/disputes", filter === null], ["Assigned to you", "/dashboard/disputes?filter=assigned", filter === "assigned"], ["Human review", "/dashboard/disputes?filter=human", filter === "human"]] as const).map(([label, href, on]) => (
            <a key={href} href={href} aria-current={on ? "page" : undefined} className={`inline-flex min-h-11 items-center rounded-full border px-4 font-semibold ${on ? "border-vault-gold bg-vault-gold text-white" : "border-hairline bg-paper text-vault-ink/80 hover:border-vault-gold hover:text-vault-ink"}`}>{label}</a>
          ))}
          {filter === "assigned" && <span className="inline-flex items-center text-vault-muted">Showing only cases assigned to you.</span>}
          {filter === "human" && <span className="inline-flex items-center text-vault-muted">Human-review cases first, then open disputes.</span>}
        </nav>
        {/* OPEN DISPUTES — first (v0.11.11, review item 19): this nav
            item used to land on the policy block while the open
            dispute itself lived on the Call Queue page. v0.11.16,
            review item 8: the resolution card lives HERE now — the
            reason, the human action (WhatsApp + what we agreed), the
            resolution note and the resulting invoice state are all on
            this page. A dispute is resolved without navigating to
            another section; the queue page's card is only a demoted
            sample-script leftover. */}
        <div className="flex flex-col">
        <section aria-label="Open disputes" className={cardCls + (filter === "human" ? " order-2 mt-6" : " order-1")}>
          <Kicker>Open disputes</Kicker>
          <h2 className="mt-2 font-vault text-[1.05rem] font-semibold">What needs a person</h2>
          {openCount > 0 && <p className="mt-1 text-sm text-vault-muted">{openCount} open · oldest first{pages > 1 ? ` · page ${page} of ${pages}` : ""}</p>}
          {shownOpenCases.length === 0 ? (
            <p className="mt-3 text-sm text-vault-muted">
              {filter === "assigned"
                ? "No open disputes are assigned to you."
                : humanReviewCount > 0
                ? `No open disputes. ${humanReviewCount} human-review case${humanReviewCount === 1 ? "" : "s"} still need${humanReviewCount === 1 ? "s" : ""} a person — listed right below, not buried in the controls.`
                : "No open disputes — nothing waiting on a person."}
            </p>
          ) : (
            <div className="mt-4 space-y-3">
              {shownOpenCases.map((d) => (
                <DisputeResolveCard key={d.id} d={toCase(d)} reviewers={reviewers} canDecide={canDecideDisputes(role)} meId={meId} isOwner={role === "admin"} />
              ))}
            </div>
          )}
        </section>

        {(filter === "assigned" ? shownEscalations.length > 0 : humanReviewCount > 0) && (
          <section aria-label="Human review cases" className={cardCls + (filter === "human" ? " order-1" : " order-2 mt-6")}>
            <Kicker>Human review · {filter === "assigned" ? shownEscalations.length : humanReviewCount} waiting</Kicker>
            <p className="mt-1 text-sm text-vault-muted">These bills are paused for a person. Assign each case here, and mark it resolved once a person has handled it — closing a case unpauses its bill.</p>
            <HumanReviewCases cases={shownEscalations} staffNames={staffNames} />
          </section>
        )}
        </div>

        {filter !== "assigned" && pages > 1 && (
          <nav aria-label="Dispute pages" className="mt-3 flex gap-4 text-sm">
            {page > 1 && <a className="font-semibold text-vault-gold" href={`?page=${page - 1}`}>Previous</a>}
            {page < pages && <a className="font-semibold text-vault-gold" href={`?page=${page + 1}`}>Next</a>}
          </nav>
        )}
        {!filter && decidedRows.length > 0 && (
          <section aria-label="Decided disputes" className={cardCls + " mt-6"}>
            <Kicker>Decided — kept on record</Kicker>
            <p className="mt-1 text-sm text-vault-muted">Decisions are permanent. A later dispute on the same bill reopens the matter as a new case linked to this one.</p>
            <div className="mt-3 space-y-3">
              {decidedRows.map((d) => (
                <DisputeResolveCard key={d.id} d={toCase(d)} reviewers={reviewers} canDecide={false} meId={meId} isOwner={false} />
              ))}
            </div>
          </section>
        )}

        {/* Contact permission, delivery rules and human review — the
            controls that only live here, collapsed so the cases above
            stay the page. */}
        <details open={humanReviewCount > 0} className="mt-10 rounded-md border border-hairline bg-vault-panel px-4 py-3">
          <summary className="min-h-11 cursor-pointer py-2 font-semibold">Contact permission, delivery rules and human review</summary>
          <p className="text-sm text-vault-muted">Call permission per shop, the late-delivery date-shift rule, and handing a case to a person. A person can always step in.</p>
          <div className="mt-4">
            <form method="get" className="mb-3 flex flex-wrap items-end gap-2 text-sm">
              <label>Find a shop (name or phone)<input name="shop" defaultValue={shopQuery} className={inputCls + " mt-1"} /></label>
              <button className="min-h-11 rounded-lg border border-hairline px-3" type="submit">Search</button>
              <span className="text-xs text-vault-muted">{shopQuery ? `${policyTotal} matching shops` : `Shops with an open dispute (${policyTotal})`}{policyTotal > POLICY_SHOPS ? ` — first ${POLICY_SHOPS} shown` : ""}. Every shop's settings are on its retailer profile.</span>
            </form>
            <PolicyPanel shops={policyShops} openCases={openCases} escalations={escalationRows} staffNames={staffNames} />
          </div>
        </details>
      </div>
    </>
  );
}
