import { aiAssistanceStatus, STATE_LABEL } from "@/lib/integrations";
import { Chip } from "../kit";
import { listShops, listInvoices, getPermissionRecords, openDisputeReasons, invoicePaidTotals, netFace, isSampleScopeWorkspace , getPool } from "@/lib/db";
import { practiceConsentGate } from "@/lib/consent";
import LiveCall from "../../LiveCall";
import CallPanel from "../../CallPanel";
import { TopBar } from "../ui";
import { dashboardDistributorId } from "../tenant";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// v0.25.0 — Practice (demo). The browser AI conversation and the fixed
// sample script used to sit under the call queue, where they looked like
// a way to call retailers. They are training material: nothing here dials
// a phone, and on real data nothing here creates a commitment (the
// server refuses — app/api/call/respond/route.ts).
export default async function PracticePage() {
  const distributorId = await dashboardDistributorId();
  const [shops, invoices, perms, reasons, paid, demo] = await Promise.all([
    listShops(distributorId), listInvoices(distributorId), getPermissionRecords(distributorId),
    openDisputeReasons(distributorId), invoicePaidTotals(distributorId), isSampleScopeWorkspace(distributorId),
  ]);
  const shopById = new Map(shops.map((shop) => [shop.id, shop]));
  // Every open invoice is practisable, not one per shop: a shop with
  // four open bills contributes four entries. Most overdue first, so
  // the picker opens on the bill that has waited longest.
  const practiceShops = invoices
    .filter((i) => i.status === "OPEN" || i.status === "DISPUTED")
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
        disputed: inv.status === "DISPUTED", disputeReason: inv.status === "DISPUTED" ? reasons.get(inv.id) ?? null : null,
        permission: gate.allowed,
        consentLabel: gate.label, consentBlockedState: gate.blockedState, consentReason: gate.reason, consentWithdrawnAt: rec?.withdrawn_at ?? null,
        phone: rec?.withdrawn_at ? "" : shop.phone,
      };
    })
    .filter((x) => x !== null)
    // Eligible first (not disputed, permission gate open), then most
    // overdue: the pickers default to the first entry, so the
    // default must be a conversation that can actually start — a
    // disputed/no-permission bill that merely waited longest used
    // to be the opening selection whenever the client-side
    // eligible-find fell back to entries[0].
    .sort((a, b) =>
      Number(b.permission && !b.disputed) - Number(a.permission && !a.disputed) ||
      a.dueDate.localeCompare(b.dueDate) || a.invoiceId - b.invoiceId);

  // v0.26.0: the same AI status Settings shows (lib/integrations.ts
  // aiAssistanceStatus), so the two pages can never disagree.
  const ai = await aiAssistanceStatus((sql, p) => getPool().query(sql, p as unknown[]), process.env, distributorId);
  return (
    <>
      <TopBar section="practice" />
      <div className="mx-auto max-w-[920px] px-5 pb-24 pt-5 min-[901px]:px-7">
        <p role="note" className="rounded-md border border-[#e6c770] bg-[#fbf1d3] px-4 py-3 text-sm text-[#4a3500]">
          <b>Practice — browser only, not a phone call.</b> Use this to practise a Bangla collection conversation in the browser.
          {demo ? " On this sample workspace, practice agreements are saved as sample records."
            : " On your real records it changes nothing — no commitment, no dispute, no permission change, no pause. To follow up with a real retailer, use Who to contact."}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-hairline bg-surface px-3 py-2 text-sm" aria-label="AI status">
          <span className="font-medium">AI assistance:</span>
          <Chip tone={ai.state === "active" ? "ok" : ai.state === "configured_untested" ? "warn" : ai.state === "not_configured" ? "muted" : "stop"}>{STATE_LABEL[ai.state]}</Chip>
          <span className="min-w-0 text-vault-muted">{ai.state === "active" ? "Typed and spoken practice are available."
            : ai.state === "configured_untested" ? "Not tested yet — the first practice turn will show whether it works."
            : ai.state === "not_configured" ? "Off — the sample script below works without AI."
            : ai.fix ?? ai.detail}</span>
          <a className="ml-auto text-sm font-semibold text-vault-gold hover:text-vault-goldsoft" href="/dashboard/settings#ai">Settings →</a>
        </div>
        <section aria-label="Practice conversation" className="mt-5">
          <h2 className="text-lg font-semibold">Practise a conversation</h2>
          <p className="mt-1 max-w-2xl text-sm text-vault-muted">
            Type what a retailer might say, or speak if audio is switched on. Amounts, dates, refusals and disputes are decided by fixed rules, not by the AI.
            Speech and text go to the AI provider only when you press a button here.
          </p>
          <div className="mt-4"><LiveCall shops={practiceShops} practice={!demo} /></div>
        </section>
        <details className="mt-8 rounded-md border border-hairline bg-vault-panel p-4">
          <summary className="cursor-pointer text-sm font-semibold">Sample script — fixed wording, for training</summary>
          <div className="mt-4"><CallPanel shops={practiceShops} /></div>
        </details>
      </div>
    </>
  );
}
