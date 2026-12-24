import StrandedHolds from "../../StrandedHolds";
import { strandedHolds } from "@/lib/escalations";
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
import { TopBar } from "../ui";
import { ActionLink, Page, PageHeader, secondaryBtn } from "../kit";
import PickLink from "../PickLink";
import { dashboardSession } from "../tenant";
import { disputeDetails, canDecideDisputes } from "@/lib/disputes";
import { getPool } from "@/lib/db";
import { dhakaToday } from "@/lib/api-helpers";
import { dhakaDateOf } from "@/lib/dates";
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
  // Open cases of this workspace, and how many of them the signed-in person has.
  const counted = (await getPool().query<{ all: string; mine: string }>(
    "SELECT count(*) AS all, count(*) FILTER (WHERE d.assigned_to=$2) AS mine FROM disputes d JOIN invoices i ON i.id=d.invoice_id WHERE i.distributor_id=$1 AND d.status='OPEN'", [distributorId, meId])).rows[0];
  const openCount = Number(counted.all), mineCount = Number(counted.mine);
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
      category: d.category, reportedCash: Number(d.reported_cash), categoryLabel: d.category_label, reason: d.reason, status: d.status, disputedAmount: d.disputed_amount, remaining: Number(d.remaining),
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
  const stranded = filter ? [] : await strandedHolds(distributorId);
  const shownOpenCases = filter === "assigned" ? openCaseRows.filter((d) => d.assigned_to === meId) : openCaseRows;
  const shownEscalations = filter === "assigned" ? escalationRows.filter((e) => e.assignee === meUsername) : escalationRows;
  const chips: [string, string, boolean, number][] = [
    ["All cases", "/dashboard/disputes", filter === null, openCount + humanReviewCount],
    ["Assigned to you", "/dashboard/disputes?filter=assigned", filter === "assigned", mineCount + escalationRows.filter((e) => e.assignee === meUsername).length],
    ["Needs a person", "/dashboard/disputes?filter=human", filter === "human", humanReviewCount],
  ];
  const today = dhakaToday();
  const daysOpen = (at: unknown) => Math.max(0, Math.round((Date.parse(today) - Date.parse(dhakaDateOf(String(at)))) / 86400000));
  // Staff who can take an escalation (v0.11.8, gap 3): active accounts only.
  // Not SRs: they work in /sr and never see this list, so a case handed to one
  // would wait unseen.
  const staffNames = (await listUsers(distributorId)).filter((u) => u.active === 1 && u.role !== "sr").map((u) => u.username);

  // v0.28.0: one list per group (open, human review, decided); a case opens in
  // place, so the page shows every case before any form.
  const card = "min-w-0";
  const head = "flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-hairline pb-2.5";
  const h2 = "text-[1.1rem] font-bold";
  const note = "text-xs text-vault-muted";
  return (
    <>
      <TopBar section="disputes" hideTitle />
      <Page>
        <PageHeader title="Problems with bills" sub="Nobody asks for money on these bills until you decide." />
        <nav aria-label="Case filter" className="my-4 flex flex-wrap gap-2 text-sm">
          {chips.map(([label, href, on, n]) => (
            <PickLink key={href} href={href} aria-current={on ? "page" : undefined} className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-[0.95rem] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold ${on ? "border-vault-gold bg-accent-soft text-vault-gold" : "border-hairline bg-surface text-vault-muted hover:border-vault-gold hover:text-vault-ink"}`}>{label}<span className={`tabular-nums ${on ? "font-bold" : ""}`}>{n}</span></PickLink>
          ))}
        </nav>
        {/* OPEN DISPUTES — first (v0.11.11, review item 19). v0.11.16,
            review item 8: each dispute is resolved here, without
            navigating to another section. */}
        <div className="flex flex-col">
        <section aria-labelledby="open-h" className={card + (filter === "human" ? " order-2 mt-10" : " order-1")}>
          <div className={head}>
            <h2 id="open-h" className={h2}>Open disputes · {filter === "assigned" ? shownOpenCases.length : openCount}</h2>
            <p className={note}>{shownOpenCases.length > 0 && <>Oldest first{filter !== "assigned" && pages > 1 ? ` · page ${page} of ${pages}` : ""}</>}</p>
          </div>
          {shownOpenCases.length === 0 ? (
            <div className="py-6"><p className="text-[0.95rem] text-vault-muted">
              {filter === "assigned"
                ? "No open disputes are assigned to you."
                : humanReviewCount > 0
                ? `No open disputes. ${humanReviewCount} human-review case${humanReviewCount === 1 ? "" : "s"} still need${humanReviewCount === 1 ? "s" : ""} a person.`
                : "No open disputes — nothing waiting on a person."}
            </p>
            {!filter && humanReviewCount === 0 && <><p className="mt-1 max-w-xl text-[0.95rem] text-vault-muted">When a shop says an amount is wrong, the case shows here and its whole bill is paused until someone decides.</p>
              <p className="mt-4"><ActionLink href="/dashboard/queue">See who to follow up</ActionLink></p></>}
            </div>
          ) : (
            <div className="divide-y divide-hairline">
              {shownOpenCases.map((d) => (
                <DisputeResolveCard key={d.id} d={toCase(d)} reviewers={reviewers} canDecide={canDecideDisputes(role)} meId={meId} isOwner={role === "admin"} daysOpen={daysOpen(d.created_at)} startOpen={shownOpenCases.length === 1 && openCount === 1} />
              ))}
            </div>
          )}
          {filter !== "assigned" && pages > 1 && (
            <nav aria-label="Dispute pages" className="flex gap-2 border-t border-hairline py-3">
              {page > 1 && <a className={secondaryBtn} href={`?page=${page - 1}`}>Previous</a>}
              {page < pages && <a className={secondaryBtn} href={`?page=${page + 1}`}>Next</a>}
            </nav>
          )}
        </section>

        {(filter === "assigned" ? shownEscalations.length > 0 : humanReviewCount > 0) && (
          <section aria-label="Human review cases" className={card + (filter === "human" ? " order-1" : " order-2 mt-10")}>
            <div className={head}>
              <h2 className={h2}>Needs a person · {filter === "assigned" ? shownEscalations.length : humanReviewCount} waiting</h2>
              <p className={note}>Paused until you close the case</p>
            </div>
            <div className="py-2"><HumanReviewCases cases={shownEscalations} staffNames={staffNames} /></div>
          </section>
        )}
        </div>

        {stranded.length > 0 && (
          <section aria-labelledby="stranded-h" className={card + " mt-10"}>
            <div className={head}>
              <h2 id="stranded-h" className={h2}>On hold with no open case · {stranded.length}</h2>
              <p className={note}>Releasing a bill records no payment</p>
            </div>
            <div><StrandedHolds holds={stranded} /></div>
          </section>
        )}

        {!filter && decidedRows.length > 0 && (
          <section aria-labelledby="decided-h" className={card + " mt-10"}>
            <div className={head}>
              <h2 id="decided-h" className={h2}>Decided — kept on record</h2>
              <p className={note}>Decisions are permanent</p>
            </div>
            <div className="divide-y divide-hairline">
              {decidedRows.map((d) => (
                <DisputeResolveCard key={d.id} d={toCase(d)} reviewers={reviewers} canDecide={false} meId={meId} isOwner={false} />
              ))}
            </div>
          </section>
        )}

        {/* Contact permission, delivery rules and human review — the
            controls that only live here, collapsed so the cases above
            stay the page. */}
        <details open={humanReviewCount > 0} className={"group mt-10 rounded-2xl border border-hairline px-5 py-2 " + card}>
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-[0.95rem] font-semibold [&::-webkit-details-marker]:hidden">Contact permission, delivery rules and human review<span aria-hidden="true" className="text-vault-gold transition-transform group-open:rotate-90">›</span></summary>
          <div className="border-t border-hairline py-4">
            <p className="text-sm text-vault-muted">Settings for each shop, and handing a case to a person. A person can always step in.</p>
            <form method="get" className="mb-4 mt-3 flex flex-wrap items-end gap-2 text-sm">
              <label className="w-full font-medium sm:w-72">Find a shop (name or phone)<input name="shop" defaultValue={shopQuery} className={inputCls + " mt-1"} /></label>
              <button className={secondaryBtn} type="submit">Search</button>
              <span className="w-full text-xs text-vault-muted">{shopQuery ? `${policyTotal} matching shop${policyTotal === 1 ? "" : "s"}` : `Shops with an open dispute (${policyTotal})`}{policyTotal > POLICY_SHOPS ? ` — first ${POLICY_SHOPS} shown` : ""}. Every shop&apos;s settings are on its retailer profile.</span>
            </form>
            <PolicyPanel shops={policyShops} openCases={openCases} escalations={escalationRows} staffNames={staffNames} />
          </div>
        </details>
      </Page>
    </>
  );
}
