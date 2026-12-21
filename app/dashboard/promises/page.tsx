import { recentEvidence } from "@/lib/db";
import { netFace } from "@/lib/db";
import { listInvoices, listPromises, getShopRule, listReceipts, paidTotalForInvoice, listInstalmentPlans, getDeliveryForPromise } from "@/lib/db";
import { evidenceSummary } from "@/lib/delivery-evidence";
import PromisePanel from "../../PromisePanel";
import ProposalList from "../../ProposalList";
import { listProposals, listDistributorCommitments, DISTRIBUTOR_COMMITMENT_KINDS } from "@/lib/commitments";
import InstalmentPlanLock from "../../InstalmentPlanLock";
import { TopBar } from "../ui";
import { dashboardDistributorId } from "../tenant";
import { formatDateBD, dhakaTodayISO, isPromiseExpired } from "@/lib/dates";
import { formatTaka } from "@/lib/format";
import { displayUsername } from "@/lib/ui";
import { Disclosure, PageHeader, StatTile } from "../kit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// v0.25.0 — Agreements · Commitments: the lifecycle on one page —
// proposals waiting for retailers, confirmed commitments (and missed
// ones), what we promised retailers, deliveries and closing, plans and
// receipts. Proposals are recorded from Follow-up, not here.
export default async function PromisesPage() {
  // v0.11.16, tenant isolation (review P0): this distributor's rows
  // only — including the receipt, so another distributor's latest
  // PromiseProof never renders here.
  const distributorId = await dashboardDistributorId();
  const evidence = await recentEvidence(distributorId);
  const invoices = await listInvoices(distributorId);
  const promises = await listPromises(distributorId);
  // v0.17.0, F-01: the Dhaka date, so an expired promise reads
  // expired on this page even before the startup job persists it.
  const todayISO = dhakaTodayISO();

  const lockedPromises = await Promise.all(promises
    // v0.17.0, F-01: an expired promise is not locked — it reads in
    // the broken history below, not here, and the panel cannot close
    // it (a paid-late promise closes through settlement, as KEPT).
    .filter((p) => p.status === "LOCKED" && !isPromiseExpired(p.status, p.promised_date, todayISO))
    .map(async (p) => {
      const rule = p.shop_id ? await getShopRule(p.shop_id) : { shiftPerLateDay: 1, maxShiftDays: 7 };
      // Outstanding balance (v0.11.16): what is still owed on this
      // invoice — the invoice amount minus matched payments — so the
      // page can show the exact promise against what is actually left.
      const invoice = invoices.find((i) => i.id === p.invoice_id);
      const outstanding = invoice ? Math.max(0, netFace(invoice) - await paidTotalForInvoice(invoice.id)) : p.amount;
      // Delivery evidence (v0.15.0, Batch 4, audit J-P1-11): the
      // latest delivery for this promise, so the Two-Way Promise's
      // fairness claim can be shown on the promise itself — its
      // structured note, its photo reference, or the honest flag that
      // nothing was recorded. No delivery yet means no evidence line.
      const delivery = await getDeliveryForPromise(p.id);
      const summary = delivery ? evidenceSummary(delivery) : null;
      return {
        id: p.id,
        label: `${p.shop_name} · ${p.invoice_number} · ${formatTaka(p.amount)}`,
        promisedDate: p.promised_date,
        originalPromisedDate: p.original_promised_date ?? null,
        deliveryLateDays: p.delivery_late_days,
        ruleShiftPerLateDay: rule.shiftPerLateDay,
        ruleMaxShiftDays: rule.maxShiftDays,
        amount: p.amount,
        outstanding,
        invoiceNumber: p.invoice_number ?? invoice?.number ?? "",
        shopName: p.shop_name ?? "",
        deliveryId: delivery?.id ?? null,
        deliveryEvidenceText: summary?.text ?? "",
        deliveryHasPhoto: summary?.hasPhoto ?? false,
        deliveryHasEvidence: summary !== null && summary.kind !== "none",
      };
    }));

  const receipts = await listReceipts(distributorId);
  // Broken promises — the history (v0.17.0, F-01): promises that did
  // not get kept. An expired promise (persisted BROKEN with
  // expired_at, or a still-LOCKED row whose date has passed) reads
  // "Expired — date passed, unpaid"; a manually broken one reads
  // "Broken". Expired counts as broken for queue trust, and
  // re-locking is allowed — the one-active-promise rule only blocks
  // LOCKED.
  const brokenPromises = promises.filter(
    (p) => p.status === "BROKEN" || isPromiseExpired(p.status, p.promised_date, todayISO)
  );
  // Instalment plans (v0.14.0, Batch 3, audit J-P1-02): the full
  // schedule a retailer picked, stored when the first instalment
  // locked. Only the LOCKED row is a promise — the TO_ARRANGE rows
  // are a plan, labelled as such, never as locked promises.
  const plans = await listInstalmentPlans(distributorId);
  const planGroups = new Map<number, typeof plans>();
  for (const p of plans) {
    const arr = planGroups.get(p.invoice_id) ?? [];
    arr.push(p);
    planGroups.set(p.invoice_id, arr);
  }
  const planStatusLabel: Record<string, string> = {
    TO_ARRANGE: "To arrange — not locked, not promised yet",
    LOCKED: "Locked",
    KEPT: "Kept ✓",
    BROKEN: "Broken",
    CLOSED: "Closed — invoice settled",
  };
  // v0.24.0 — both sides of the agreement on one page.
  const [awaiting, ourOpen] = await Promise.all([
    listProposals(distributorId, { open: true, limit: 100 }),
    listDistributorCommitments(distributorId, { open: true, limit: 100 }),
  ]);
  // v0.27.0: each part of the page is a card; the four counts lead as tiles.
  const sec = "scroll-mt-4 rounded-xl border border-hairline bg-surface p-4 shadow-card sm:p-5";
  return (
    <>
      <TopBar section="commitments" hideTitle />
      <div className="mx-auto grid max-w-[1100px] grid-cols-[minmax(0,1fr)] gap-5 px-5 pb-24 pt-5 min-[901px]:px-7">
        <div>
          <PageHeader title="Commitments" sub="Proposal → the retailer answers → confirmed commitment → kept or missed. A commitment is never a payment." />
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile label="Waiting for the retailer" value={awaiting.length} hint="Proposals sent" href="#proposals" icon="clock" tone={awaiting.length ? "info" : undefined} />
            <StatTile label="Confirmed commitments" value={lockedPromises.length} hint="Agreed — not money yet" href="#confirmed" icon="calendar" />
            <StatTile label="Missed" value={brokenPromises.length} hint="Back in Follow-up" href="#confirmed" icon="alert" tone={brokenPromises.length ? "stop" : undefined} />
            <StatTile label="What we promised" value={ourOpen.length} hint="Open distributor commitments" href="#ours" icon="agreements" tone={ourOpen.some((c) => c.overdue) ? "warn" : undefined} />
          </div>
        </div>
        <Disclosure summary="How commitments and the weekly limit work">
        <p className="max-w-3xl">
          Discussion → <b>proposal</b> (staff record it after talking with the retailer, in Follow-up) → <b>the retailer answers</b> on their own link, or staff record the answer in person with the retailer present (staff-attested) → <b>confirmed commitment</b> → kept or missed.
          A commitment is never a payment: a bill goes down only when money is verified.
          The retailer sets one weekly limit shared across every distributor they deal with; you see only your own commitments — never another distributor&apos;s promises, and never how much room is left. The limit figure itself is owner-only: the workspace owner can see it on the shop profile, other staff see only whether a proposal fits.
        </p>
        </Disclosure>

        <section id="proposals" aria-labelledby="proposals-h" className={sec}>
          <h2 id="proposals-h" className="text-base font-semibold">Waiting for the retailer&apos;s answer · {awaiting.length}</h2>
          <p className="mt-0.5 text-sm text-vault-muted">Nothing to do unless the retailer has not seen the terms — send their review link from the follow-up page. There is no confirm button here: the retailer answers on their link, or staff record their answer in person with the retailer present.</p>
          <div className="mt-2"><ProposalList rows={awaiting.map((p) => ({ id: p.id, shopId: p.shop_id, shopName: p.shop_name, invoiceNumber: p.invoice_number, amount: Number(p.amount),
            date: p.promised_date, proposedBy: p.proposed_by, retailerSaidYes: p.retailer_said_yes, channel: p.channel, recordedBy: p.recorded_by_name, createdAt: new Date(p.created_at).toISOString() }))} /></div>
        </section>

        <section id="confirmed" aria-labelledby="confirmed-h" className={sec}>
          <h2 id="confirmed-h" className="text-base font-semibold">Confirmed commitments · {lockedPromises.length}</h2>
          {lockedPromises.length === 0 ? <p className="text-sm text-vault-muted">None open. A commitment appears here after the retailer answers a proposal (their link, or staff-attested in person).</p> : (
            <ul className="mt-2 divide-y divide-hairline rounded-lg border border-hairline bg-vault-panel text-sm">
              {lockedPromises.map((p) => (
                <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-3 py-2">
                  <span><b>{p.shopName}</b> · {p.invoiceNumber} · Promised <b>{formatTaka(p.amount)}</b> · Promised for <b>{formatDateBD(p.promisedDate)}</b>
                    {p.originalPromisedDate && p.originalPromisedDate !== p.promisedDate ? <span className="text-vault-muted"> (moved from {formatDateBD(p.originalPromisedDate)} because the delivery was late)</span> : null}</span>
                  <span className="text-vault-muted">Still owed on the invoice <b>{formatTaka(p.outstanding)}</b></span>
                  {p.deliveryId !== null && (p.deliveryHasEvidence
                    ? <span className="w-full text-xs text-vault-muted">Delivery evidence: <b className="text-vault-ink">{p.deliveryEvidenceText || "Photo evidence"}</b>{p.deliveryHasPhoto && <a href={`/api/deliveries/${p.deliveryId}/photo`} className="ml-2 font-semibold text-vault-gold hover:text-vault-goldsoft">View photo →</a>}</span>
                    : <span className="w-full text-xs font-semibold text-[#7a5500]">No evidence recorded for this delivery</span>)}
                </li>))}
            </ul>
          )}
          {brokenPromises.length > 0 && (<>
            <h3 className="mt-4 text-sm font-semibold">Missed · {brokenPromises.length}</h3>
            <ul className="mt-1 divide-y divide-hairline rounded-lg border border-hairline bg-vault-panel text-sm">
              {brokenPromises.slice(0, 50).map((p) => (
                <li key={p.id} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                  <span><b>{p.shop_name}</b> · {p.invoice_number} · {formatTaka(p.amount)} by {formatDateBD(p.promised_date)}</span>
                  <span className="text-[#7a5500]">{(p.expired_at && p.expired_at !== "") || isPromiseExpired(p.status, p.promised_date, todayISO) ? "Date passed — not paid" : "Marked missed"}</span>
                </li>))}
            </ul>
            <p className="mt-1 text-xs text-vault-muted">A missed commitment returns to Follow-up, where new terms can be proposed and answered.</p>
          </>)}
        </section>

        <section id="ours" aria-labelledby="ours-h" className={sec}>
          <h2 id="ours-h" className="text-base font-semibold">What we promised retailers · {ourOpen.length} open</h2>
          {ourOpen.length === 0 ? <p className="text-sm text-vault-muted">None open. Record one on a retailer&apos;s profile (for example: send a corrected bill, collect returns).</p> : (
            <ul className="mt-2 divide-y divide-hairline rounded-lg border border-hairline bg-vault-panel text-sm">{ourOpen.map((c) => (
              <li key={c.id} className="px-3 py-2"><a className="font-semibold text-vault-ink hover:text-vault-goldsoft" href={`/dashboard/shops/${c.shop_id}#agreements`}>{c.shop_name}</a> · {DISTRIBUTOR_COMMITMENT_KINDS[c.kind as keyof typeof DISTRIBUTOR_COMMITMENT_KINDS] ?? c.kind} — {c.description}
                <span className={`block text-xs ${c.overdue ? "font-semibold text-[#a1261b]" : "text-vault-muted"}`}>{c.overdue ? `Late — was due ${formatDateBD(c.due_date)}` : `Due ${formatDateBD(c.due_date)}`}{c.assigned_name ? ` · ${displayUsername(c.assigned_name)}` : " · nobody assigned"}</span></li>))}</ul>
          )}
        </section>

        <section id="deliveries" aria-labelledby="deliveries-h" className={sec}>
          <h2 id="deliveries-h" className="text-base font-semibold">Deliveries and closing a commitment</h2>
          <p className="text-sm text-vault-muted">Record a delivery with evidence (a late delivery moves the commitment date by the shop&apos;s rule), or close a commitment as kept or missed.</p>
          <div className="mt-3"><PromisePanel lockOptions={[]} lockedPromises={lockedPromises} showPropose={false} /></div>
        </section>

        {planGroups.size > 0 && (
          <section aria-labelledby="plans-h" className={sec}>
            <h2 id="plans-h" className="text-base font-semibold">Instalment plans</h2>
            <div className="mt-2 grid gap-4">
              {[...planGroups.entries()].map(([invoiceId, rows]) => {
                const first = rows[0];
                const total = rows.length;
                const invoice = invoices.find((i) => i.id === invoiceId);
                const hasLocked = promises.some((p) => p.invoice_id === invoiceId && p.status === "LOCKED" && !isPromiseExpired(p.status, p.promised_date, todayISO));
                const next = rows.find((r) => r.status === "TO_ARRANGE");
                return (
                  <div key={invoiceId} className="rounded-lg border border-hairline bg-vault-panel px-3 py-2">
                    <b className="text-sm">{first.shop_name} · {first.invoice_number} — plan of {total}</b>
                    <div className="mt-1 space-y-1">
                      {rows.map((r) => (
                        <div key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                          <span>{r.plan_index} of {total}</span><span><b>{formatTaka(r.amount)}</b></span><span>Due <b>{formatDateBD(r.due_date)}</b></span>
                          <span className="text-vault-muted">{planStatusLabel[r.status] ?? r.status}</span>
                          {next && r.id === next.id && invoice?.status === "OPEN" && !hasLocked && <InstalmentPlanLock invoiceId={invoiceId} amount={r.amount} dueDate={r.due_date} />}
                        </div>))}
                    </div>
                  </div>);
              })}
            </div>
          </section>
        )}

        <section aria-labelledby="receipts-h" className={sec}>
          <h2 id="receipts-h" className="text-base font-semibold">Receipt history · {receipts.length} kept commitment{receipts.length === 1 ? "" : "s"}</h2>
          <p className="text-sm text-vault-muted">Voluntary · positive only · no score. Each kept commitment gets a receipt anyone can check, without signing in.</p>
          {receipts.length > 0 && (
            <ul className="mt-2 divide-y divide-hairline rounded-lg border border-hairline bg-vault-panel text-sm">
              {receipts.map((r) => (
                <li key={r.code} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                  <span><b className="font-mono">#{r.code}</b> · {r.shop_name} · {r.invoice_number} · {formatTaka(r.amount)} · {formatDateBD(r.promised_date)}</span>
                  <a href={`/receipts/verify?code=${r.code}`} className="font-semibold text-vault-gold hover:text-vault-goldsoft">Check →</a>
                </li>))}
            </ul>
          )}
          {evidence.length > 0 && (
            <details className="mt-3 text-sm"><summary className="cursor-pointer text-vault-gold">Agreement and payment evidence codes ({evidence.length})</summary>
              <ul className="mt-2 space-y-1">{evidence.map((e) => <li key={e.code}>{e.invoice_number} · {e.kind} · {formatTaka(e.amount)} · {e.provenance} · {e.environment} · <a className="font-mono text-vault-gold hover:text-vault-goldsoft" href={`/receipts/verify?code=${e.code}`}>{e.code}</a></li>)}</ul>
            </details>
          )}
        </section>
      </div>
    </>
  );
}
