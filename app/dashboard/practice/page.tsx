import { aiAssistanceStatus, STATE_LABEL } from "@/lib/integrations";
import { Card, Chip, Page, PageHeader, WithRail } from "../kit";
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
  const sampleNote = demo ? "On this sample workspace, practice agreements are saved as sample records."
    : "On your real records it changes nothing — no commitment, no dispute, no permission change, no pause. To follow up with a real retailer, use Who to contact.";
  return (
    <>
      <TopBar section="practice" hideTitle />
      <Page>
        <PageHeader title="Practise a conversation" sub={<><b className="font-semibold text-vault-ink">Practice — browser only, not a phone call.</b> {sampleNote}</>} />
        <WithRail className="mt-5" rail={<>
          <Card title="AI status" actions={<a className="text-sm font-semibold text-vault-gold hover:text-vault-goldsoft" href="/dashboard/settings#ai">Settings →</a>}>
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">AI assistance:</span>
              <Chip tone={ai.state === "active" ? "ok" : ai.state === "configured_untested" ? "warn" : ai.state === "not_configured" ? "muted" : "stop"}>{STATE_LABEL[ai.state]}</Chip>
            </p>
            <p className="mt-1.5 text-sm text-vault-muted">{ai.state === "active" ? "Typed and spoken practice are available."
              : ai.state === "configured_untested" ? "The first practice turn will show whether it works."
              : ai.state === "not_configured" ? "The sample script works without AI."
              : ai.fix ?? ai.detail}</p>
          </Card>
          <Card title="How practice works">
            <ul className="grid list-disc gap-1.5 pl-4 text-sm text-vault-muted marker:text-hairline">
              <li>You play the retailer: type what they might say, or speak if audio is on.</li>
              <li>Amounts, dates, refusals and disputes are decided by fixed rules, not by the AI.</li>
              <li>Speech and text go to the AI provider only when you press a button here.</li>
            </ul>
          </Card>
        </>}>
          {practiceShops.length === 0 ? (
            <p className="rounded-xl border border-hairline bg-surface px-4 py-4 text-sm text-vault-muted shadow-card">
              No bill can be practised on right now. Held, disputed and settled bills are not listed for practice — pick this up again once a bill is open and clear.
            </p>
          ) : <LiveCall shops={practiceShops} practice={!demo} />}
          <details className="rounded-xl border border-hairline bg-surface shadow-card">
            <summary className="min-h-11 cursor-pointer px-4 py-3 text-sm font-semibold">Sample script — fixed wording, for training</summary>
            <div className="border-t border-hairline p-4"><CallPanel shops={practiceShops} /></div>
          </details>
        </WithRail>
      </Page>
    </>
  );
}
