import { listShops, listInvoices, getPermissionRecords, openDisputeReasons, invoicePaidTotals, netFace, isDisposableDemo } from "@/lib/db";
import { consentVerdict, hasCallConsent, consentKind, consentBlockedState } from "@/lib/consent";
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
    openDisputeReasons(distributorId), invoicePaidTotals(distributorId), isDisposableDemo(),
  ]);
  const byShop = new Map<number, typeof invoices>();
  for (const inv of invoices) byShop.set(inv.shop_id, [...(byShop.get(inv.shop_id) ?? []), inv]);
  const practiceShops = shops.map((shop) => {
    const invs = byShop.get(shop.id) ?? [];
    const primary = invs.find((i) => i.status === "DISPUTED") ?? invs.find((i) => i.status === "OPEN");
    if (!primary) return null;
    const rec = perms.get(shop.id);
    return {
      shopId: shop.id, shopName: shop.name, invoiceId: primary.id, number: primary.number, amount: primary.amount,
      remaining: Math.max(0, netFace(primary) - (paid.get(primary.id) ?? 0)),
      disputed: primary.status === "DISPUTED", disputeReason: primary.status === "DISPUTED" ? reasons.get(primary.id) ?? null : null,
      permission: hasCallConsent(rec) || (demo && consentKind(rec) === "demo"),
      consentLabel: consentVerdict(rec), consentBlockedState: consentBlockedState(rec, { demoWorkspace: demo }), consentWithdrawnAt: rec?.withdrawn_at ?? null,
      phone: rec?.withdrawn_at ? "" : shop.phone,
    };
  }).filter((x) => x !== null).sort((a, b) => Number(!b.disputed && b.permission) - Number(!a.disputed && a.permission));

  return (
    <>
      <TopBar section="practice" />
      <div className="mx-auto max-w-[920px] px-5 pb-24 pt-5 min-[901px]:px-7">
        <p role="note" className="rounded-md border border-[#e6c770] bg-[#fbf1d3] px-4 py-3 text-sm text-[#4a3500]">
          <b>Practice — browser only, not a phone call.</b> Use this to practise a Bangla collection conversation in the browser.
          {demo ? " On this sample workspace, practice agreements are saved as sample records."
            : " On your real records it changes nothing — no commitment, no dispute, no permission change, no pause. To follow up with a real retailer, use Who to contact."}
        </p>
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
