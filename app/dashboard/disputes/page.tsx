import {
  listShops, listInvoices, getPermissions, getShopRule,
  listEscalations, listUsers, openDisputeReason,
} from "@/lib/db";
import PolicyPanel from "../../PolicyPanel";
import { fmt, cardCls, Kicker, SectionHeading, TopBar } from "../ui";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Disputes (v0.11.11): this page shows only Responsible AI — disputes
// and escalations — nothing else.
export default async function DisputesPage() {
  const shops = listShops();
  const invoices = listInvoices();

  // Default-deny (v0.11.0, Phase 2 item 2d): a shop with no permission
  // record is NOT callable, so the fallback here is false, not true.
  const permissions = getPermissions();
  const policyShops = shops.map((s2) => ({
    shopId: s2.id, shopName: s2.name, permission: permissions.get(s2.id) ?? false,
    deliveryRule: getShopRule(s2.id),
    hasOpenDispute: invoices.some((i) => i.shop_id === s2.id && i.status === "DISPUTED"),
  }));
  const openDisputes = invoices
    .filter((i) => i.status === "DISPUTED")
    .map((i) => ({
      invoiceId: i.id,
      shopName: shops.find((s) => s.id === i.shop_id)?.name ?? "",
      number: i.number,
      amount: i.amount,
      reason: openDisputeReason(i.id),
    }));
  const openCases = invoices
    .filter((i) => i.status !== "SETTLED")
    .map((i) => ({ invoiceId: i.id, label: `${shops.find((s) => s.id === i.shop_id)?.name ?? ""} · ${i.number} · ${fmt(i.amount)}` }));
  const escalationRows = listEscalations().map((e) => ({
    id: e.id, shopName: e.shop_name, invoiceNumber: e.invoice_number, summary: e.summary,
    assignee: e.assignee ?? "",
  }));
  // Staff who can take an escalation (v0.11.8, gap 3): active accounts only.
  const staffNames = listUsers().filter((u) => u.active === 1).map((u) => u.username);

  return (
    <>
      <TopBar section="disputes" />

      <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
        {/* OPEN DISPUTES — first (v0.11.11, review item 19): this nav
            item used to land on the policy block while the open
            dispute itself lived on the Call Queue page. The dispute
            card (reason, WhatsApp, "what we agreed", resolve) is on
            the queue page, linked from each row below. */}
        <section aria-label="Open disputes" className={cardCls}>
          <Kicker>Open disputes</Kicker>
          <h2 className="mt-2 font-vault text-[1.05rem] font-semibold">What needs a person</h2>
          {openDisputes.length === 0 ? (
            <p className="mt-3 text-sm text-vault-muted">No open disputes — nothing waiting on a person.</p>
          ) : (
            <div className="mt-4 space-y-3">
              {openDisputes.map((d) => (
                <div key={d.invoiceId} className="rounded-xl border border-red-400/40 bg-red-400/10 px-4 py-3">
                  <p className="text-sm font-semibold text-vault-ink">
                    {d.shopName} · {d.number} · {fmt(d.amount)}
                  </p>
                  {d.reason && (
                    <p className="mt-1 text-sm leading-relaxed text-red-200">“{d.reason}”</p>
                  )}
                  <p className="mt-2 text-sm">
                    <a
                      href="/dashboard/queue#call"
                      className="font-semibold text-vault-gold underline underline-offset-2 hover:text-vault-goldsoft"
                    >
                      Open the dispute card →
                    </a>
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* RESPONSIBLE AI — disputes + escalations live here */}
        <section className="mt-12">
          <Kicker>Responsible AI</Kicker>
          <SectionHeading>
            A person can{" "}<span className="italic text-vault-gold">always step in.</span>
          </SectionHeading>
          <div className="mt-6">
            <PolicyPanel shops={policyShops} openCases={openCases} escalations={escalationRows} staffNames={staffNames} />
          </div>
        </section>
      </div>
    </>
  );
}
