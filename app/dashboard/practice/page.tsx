import { aiAssistanceStatus, STATE_LABEL } from "@/lib/integrations";
import { callingGate } from "@/lib/workspace";
import { Chip, Disclosure, Page, PageHeader } from "../kit";
import { listShops, listInvoices, getPermissionRecords, openDisputeReasons, invoicePaidTotals, netFace, isSampleScopeWorkspace , getPool } from "@/lib/db";
import { practiceConsentGate } from "@/lib/consent";
import LiveCall from "../../LiveCall";
import CallPanel from "../../CallPanel";
import { TopBar } from "../ui";
import { dashboardSession } from "../tenant";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// v0.25.0 — Practice (demo). The browser AI conversation and the fixed
// sample script used to sit under the call queue, where they looked like
// a way to call retailers. They are training material: nothing here dials
// a phone, and on real data nothing here creates a commitment (the
// server refuses — app/api/call/respond/route.ts).
export default async function PracticePage() {
  const { distributorId, role } = await dashboardSession();
  const [shops, invoices, perms, reasons, paid, demo] = await Promise.all([
    listShops(distributorId), listInvoices(distributorId), getPermissionRecords(distributorId),
    openDisputeReasons(distributorId), invoicePaidTotals(distributorId), isSampleScopeWorkspace(distributorId),
  ]);
  const shopById = new Map(shops.map((shop) => [shop.id, shop]));
  // Every practisable invoice is listed, not one per shop: a shop with
  // four open bills contributes four entries. Held, disputed and
  // settled bills never appear in the picker (v0.26.2): only a plain
  // OPEN bill with no open dispute, no human-help hold and no
  // historical-review hold can be practised on — the server hard-blocks
  // the same states (lib/browser-turns.ts practiceBillBlock), so the
  // picker never offers a start the server then refuses. Consent
  // gating is unchanged: a no-permission bill still lists, blocked,
  // with its unblock guidance. Most overdue first, so the picker
  // opens on the bill that has waited longest.
  const practiceShops = invoices
    .filter((i) => i.status === "OPEN" && i.human_help !== true && i.historical_hold !== true && !reasons.has(i.id))
    .map((inv) => {
      const shop = shopById.get(inv.shop_id);
      if (!shop) return null;
      const remaining = Math.max(0, netFace(inv) - (paid.get(inv.id) ?? 0));
      if (remaining <= 0) return null;
      const rec = perms.get(shop.id);
      // One gate derivation (lib/consent.ts practiceConsentGate) —
      // the same verdict + reason the server enforces, so this
      // picker can never offer a start the server then refuses.
      const gate = practiceConsentGate(rec, { demoWorkspace: demo });
      return {
        shopId: shop.id, shopName: shop.name, invoiceId: inv.id, number: inv.number, amount: inv.amount,
        remaining, dueDate: String(inv.due_date).slice(0, 10),
        // Disputed bills are filtered out above; the fields stay so
        // LiveCall/CallPanel keep their blocked-state defence.
        disputed: false, disputeReason: null,
        permission: gate.allowed,
        consentLabel: gate.label, consentBlockedState: gate.blockedState, consentReason: gate.reason, consentWithdrawnAt: rec?.withdrawn_at ?? null,
        phone: rec?.withdrawn_at ? "" : shop.phone,
      };
    })
    .filter((x) => x !== null)
    // Eligible first (permission gate open; disputed/held/settled
    // bills are already excluded above, so `disputed` is always
    // false here), then most overdue: the pickers default to the
    // first entry, so the default must be a conversation that can
    // actually start — a no-permission bill that merely waited
    // longest used to be the opening selection whenever the
    // client-side eligible-find fell back to entries[0].
    .sort((a, b) =>
      Number(b.permission && !b.disputed) - Number(a.permission && !a.disputed) ||
      a.dueDate.localeCompare(b.dueDate) || a.invoiceId - b.invoiceId);

  // v0.26.0: the same AI status Settings shows (lib/integrations.ts
  // aiAssistanceStatus), so the two pages can never disagree.
  const ai = await aiAssistanceStatus((sql, p) => getPool().query(sql, p as unknown[]), process.env, distributorId);
  // The conversation route refuses a workspace that is on trial, suspended or
  // without this feature; the page says so before Start is pressed.
  const gate = await callingGate(distributorId);
  const on = ai.state === "active" || ai.state === "configured_untested";
  return (
    <>
      <TopBar section="practice" hideTitle />
      <Page>
        <PageHeader title="Practise a conversation" sub={<><b className="font-semibold text-vault-ink">Practice — browser only, not a phone call.</b> You play the shop. Nothing is saved to a real record.</>} />
        <div className="mt-6">
          {practiceShops.length === 0 ? (
            <div className="rounded-2xl bg-[#f3f7f5] px-5 py-6"><p className="font-semibold">No bill can be practised on right now.</p><p className="mt-1 text-[0.95rem] text-vault-muted">Practice needs one open bill. Paid bills, and bills with a problem, are not listed.</p></div>
          ) : <LiveCall shops={practiceShops} practice closed={gate.ok ? null : gate.error} ai={
            <div key="ai" className="px-1">
              <p className="flex flex-wrap items-center gap-2 text-[0.95rem]"><span className="font-bold">AI assistance:</span>
                <Chip tone={ai.state === "active" ? "ok" : ai.state === "configured_untested" ? "warn" : ai.state === "not_configured" ? "muted" : "stop"}>{STATE_LABEL[ai.state]}</Chip></p>
              <p className="mt-1 text-[0.92rem] text-vault-muted">{ai.state === "active" ? "Typed and spoken practice are available."
                : ai.state === "configured_untested" ? "The first practice turn will show whether it works."
                : ai.state === "not_configured" ? "Fixed rules answer clear replies, such as the ones suggested. Free talk and voice need the AI."
                : ai.fix ?? ai.detail}</p>
              {!on && role === "admin" && <a className="inline-flex min-h-11 items-center text-[0.95rem] font-semibold text-vault-gold hover:text-vault-goldsoft" href="/dashboard/settings#ai">Open AI settings →</a>}
              <Disclosure summary="How practice works">
                <p>Amounts, dates, refusals and problems are decided by fixed rules, not by the AI. Words go to the AI provider only when you press a button here.</p>
              </Disclosure>
            </div>} />}
          {practiceShops.length > 0 && <details id="script" className="group mt-8 rounded-2xl border border-hairline bg-surface">
            <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-5 py-3 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold [&::-webkit-details-marker]:hidden"><span>Example script <span className="font-normal text-vault-muted">— fixed wording, for training</span></span><span aria-hidden="true" className="text-vault-gold transition-transform group-open:rotate-90">›</span></summary>
            <div className="border-t border-hairline p-5"><CallPanel shops={practiceShops} /></div>
          </details>}
        </div>
      </Page>
    </>
  );
}
