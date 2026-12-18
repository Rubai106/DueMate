import { consentVerdict } from "@/lib/consent";
import {
  listShops, listInvoices, getPermissions, getPermissionRecords,
  isRetailerVerifiedConsent, 
  listEscalations, listUsers, openDisputeReasons,
} from "@/lib/db";
import { parseDeliveryRule } from "@/lib/rules";
import PolicyPanel from "../../PolicyPanel";
import DisputeResolveCard from "../../DisputeResolveCard";
import { cardCls, Kicker, SectionHeading, TopBar } from "../ui";
import { dashboardDistributorId } from "../tenant";
import { formatTaka } from "@/lib/format";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Disputes (v0.11.11): this page shows only Responsible AI — disputes
// and escalations — nothing else.
export default async function DisputesPage() {
  // v0.11.16, tenant isolation (review P0): this distributor's rows
  // only, permissions included (scoped query, v0.23.12 scalability). The staff list for escalation assignment is
  // this distributor's active accounts only.
  const distributorId = await dashboardDistributorId();
  const shops = await listShops(distributorId);
  const invoices = await listInvoices(distributorId);

  // Default-deny (v0.11.0, Phase 2 item 2d): a shop with no permission
  // record is NOT callable, so the fallback here is false, not true.
  const permissions = await getPermissions(distributorId);
  const permissionRecords = await getPermissionRecords(distributorId);
  const policyShops = await Promise.all(shops.map(async (s2) => {
    const rec = permissionRecords.get(s2.id);
    return {
      shopId: s2.id, shopName: s2.name, permission: permissions.get(s2.id) ?? false,
      // v0.22.0: parsed from the row already loaded (was one query per shop).
      deliveryRule: parseDeliveryRule(s2.delivery_rule),
      hasOpenDispute: invoices.some((i) => i.shop_id === s2.id && i.status === "DISPUTED"),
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
  const reasons=await openDisputeReasons(distributorId);
  const shopsById=new Map(shops.map(s=>[s.id,s]));
  const openDisputes = invoices
    .filter((i) => i.status === "DISPUTED")
    .map((i) => {
      const shop = shopsById.get(i.shop_id);
      return {
        invoiceId: i.id,
        shopName: shop?.name ?? "",
        number: i.number,
        amount: Number(i.accounting_remainder ?? i.amount),
        reason: reasons.get(i.id) ?? null,
        phone: shop?.phone && !permissionRecords.get(i.shop_id)?.withdrawn_at ? shop.phone : null,
      };
    });
  // v0.22.0 (performance): the escalation picker carries every disputed
  // invoice plus the 500 most overdue others — not every unsettled invoice
  // (48,000 options at 50k invoices).
  const openCases = invoices
    .filter((i) => i.status !== "SETTLED")
    .sort((a, b) => Number(b.status === "DISPUTED") - Number(a.status === "DISPUTED") || String(a.due_date).localeCompare(String(b.due_date)))
    .slice(0, 500 + invoices.filter((i) => i.status === "DISPUTED").length)
    .map((i) => ({ invoiceId: i.id, label: `${shopsById.get(i.shop_id)?.name ?? ""} · ${i.number} · ${formatTaka(Number(i.accounting_remainder ?? i.amount))}` }));
  const allEscalations = await listEscalations(distributorId);
  const humanReviewCount = allEscalations.filter((e) => e.status === "OPEN").length;
  const escalationRows = allEscalations.filter((e) => e.status === "OPEN").map((e) => ({
    id: e.id, shopName: e.shop_name, invoiceNumber: e.invoice_number, summary: e.summary,
    assignee: e.assignee ?? "",
  }));
  // Staff who can take an escalation (v0.11.8, gap 3): active accounts only.
  const staffNames = (await listUsers(distributorId)).filter((u) => u.active === 1).map((u) => u.username);

  return (
    <>
      <TopBar section="disputes" />

      <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
        {/* OPEN DISPUTES — first (v0.11.11, review item 19): this nav
            item used to land on the policy block while the open
            dispute itself lived on the Call Queue page. v0.11.16,
            review item 8: the resolution card lives HERE now — the
            reason, the human action (WhatsApp + what we agreed), the
            resolution note and the resulting invoice state are all on
            this page. A dispute is resolved without navigating to
            another section; the queue page's card is only a demoted
            sample-script leftover. */}
        <section aria-label="Open disputes" className={cardCls}>
          <Kicker>Open disputes</Kicker>
          <h2 className="mt-2 font-vault text-[1.05rem] font-semibold">What needs a person</h2>
          {openDisputes.length === 0 ? (
            <p className="mt-3 text-sm text-vault-muted">
              {humanReviewCount > 0
                ? `No open disputes — but ${humanReviewCount} case${humanReviewCount === 1 ? " is" : "s are"} with human review below, still waiting on a person.`
                : "No open disputes — nothing waiting on a person."}
            </p>
          ) : (
            <div className="mt-4 space-y-3">
              {openDisputes.map((d) => (
                <DisputeResolveCard
                  key={d.invoiceId}
                  invoiceId={d.invoiceId}
                  shopName={d.shopName}
                  number={d.number}
                  amount={formatTaka(d.amount)}
                  reason={d.reason}
                  phone={d.phone}
                />
              ))}
            </div>
          )}
        </section>

        {/* RESPONSIBLE AI — disputes + escalations live here */}
        <section className="mt-12">
          <Kicker>Responsible AI</Kicker>
          <SectionHeading>
            A person can{" "}always step in.
          </SectionHeading>
          <div className="mt-6">
            <PolicyPanel shops={policyShops} openCases={openCases} escalations={escalationRows} staffNames={staffNames} />
          </div>
        </section>
      </div>
    </>
  );
}
