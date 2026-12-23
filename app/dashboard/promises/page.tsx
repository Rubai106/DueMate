import { recentEvidence } from "@/lib/db";
import { netFace } from "@/lib/db";
import { listInvoices, coveredByPromise, listPromises, getShopRule, listReceipts, paidTotalForInvoice, listInstalmentPlans, getDeliveryForPromise } from "@/lib/db";
import { evidenceSummary } from "@/lib/delivery-evidence";
import PromisePanel from "../../PromisePanel";
import ConfirmedCommitments from "../../ConfirmedCommitments";
import ProposalList from "../../ProposalList";
import { listProposals, listDistributorCommitments, DISTRIBUTOR_COMMITMENT_KINDS } from "@/lib/commitments";
import InstalmentPlanLock from "../../InstalmentPlanLock";
import { TopBar } from "../ui";
import { dashboardDistributorId } from "../tenant";
import { formatDateBD, dhakaTodayISO, isPromiseExpired } from "@/lib/dates";
import { formatTaka } from "@/lib/format";
import { displayUsername } from "@/lib/ui";
import { Avatar, Card, Chip, Disclosure, moneyCls, Page, PageHeader, Section, StatTile, tableCls, tdCls, thCls, tilesCls } from "../kit";

import SideSheet, { PickButton } from "../SideSheet";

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

  const toRow = async (p: (typeof promises)[number], expired = false) => {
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
      covered: (await coveredByPromise(p.invoice_id)).get(p.id) ?? 0,
      expired,
      outstanding,
      invoiceNumber: p.invoice_number ?? invoice?.number ?? "",
      shopName: p.shop_name ?? "",
      deliveryId: delivery?.id ?? null,
      deliveryEvidenceText: summary?.text ?? "",
      deliveryHasPhoto: summary?.hasPhoto ?? false,
      deliveryHasEvidence: summary !== null && summary.kind !== "none",
    };
  };
  // v0.17.0, F-01: an expired promise is not locked — it reads in
  // the broken history below, not here, and the panel cannot close
  // it (a paid-late promise closes through settlement, as KEPT).
  const lockedPromises = await Promise.all(promises
    .filter((p) => p.status === "LOCKED" && !isPromiseExpired(p.status, p.promised_date, todayISO)).map((p) => toRow(p)));
  // v0.28.0 (F9): our own late delivery can still be recorded after the
  // date passed. Only the bill's newest promise, and only on an open bill.
  const latePromises = await Promise.all(promises
    .filter((p) => ((p.status === "BROKEN" && !!p.expired_at) || isPromiseExpired(p.status, p.promised_date, todayISO))
      && !promises.some((x) => x.invoice_id === p.invoice_id && x.id > p.id)
      && ["OPEN", "DELIVERY_REVIEW"].includes(invoices.find((i) => i.id === p.invoice_id)?.status ?? ""))
    .slice(0, 50).map((p) => toRow(p, true)));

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
  // v0.28.0: each state is its own card with one status in the header
  // (waiting / agreed / missed / our side), so rows carry only facts. The
  // side rail holds the one form that acts on a confirmed commitment, then
  // our own promises and the receipts.
  const missed = brokenPromises.slice(0, 50);
  return (
    <>
      <TopBar section="commitments" hideTitle />
      <Page>
        <PageHeader title="Promises to pay" sub="Dates shops agreed to pay. A promise is not a payment." />
        {awaiting.length + brokenPromises.length + ourOpen.length > 0 && <div className={`mt-5 ${tilesCls}`}>
          {awaiting.length > 0 && <StatTile label="Waiting for the shop's yes" value={awaiting.length} hint="Not agreed yet" href="#proposals" tone="info" />}
          <StatTile label="Agreed" value={lockedPromises.length} hint="Not paid yet" href="#confirmed" tone="ok" />
          {brokenPromises.length > 0 && <StatTile label="Date passed" value={brokenPromises.length} hint="Not paid — back in Follow-up" href="#missed" tone="stop" />}
          {ourOpen.length > 0 && <StatTile label="What we promised" value={ourOpen.length} hint="Our open tasks" href="#ours" tone={ourOpen.some((c) => c.overdue) ? "warn" : undefined} />}
        </div>}

        <div className="mt-9 grid gap-10">
          {awaiting.length > 0 && <Section id="proposals" tone="info" title="Waiting for the shop’s yes" count={awaiting.length}>
            <ProposalList rows={awaiting.map((p) => ({ id: p.id, shopId: p.shop_id, shopName: p.shop_name, invoiceNumber: p.invoice_number, amount: Number(p.amount),
              date: p.promised_date, proposedBy: p.proposed_by, retailerSaidYes: p.retailer_said_yes, channel: p.channel, recordedBy: p.recorded_by_name, createdAt: new Date(p.created_at).toISOString() }))} />
          </Section>}

          <Section id="confirmed" tone="ok" title="Agreed dates" count={lockedPromises.length}>
            <ConfirmedCommitments rows={lockedPromises} />
          </Section>

          {brokenPromises.length > 0 && (
            <Section id="missed" tone="stop" title="Date passed" count={brokenPromises.length} actions={brokenPromises.length > missed.length ? <span className="text-xs text-vault-muted">First {missed.length} shown</span> : undefined}>
              <div>
                <table className={tableCls}>
                  <caption className="sr-only">Missed commitments</caption>
                  <thead><tr>
                    <th scope="col" className={thCls + " pl-0"}>Retailer</th>
                    <th scope="col" className={thCls + " hidden sm:table-cell"}>Bill</th>
                    <th scope="col" className={thCls + " text-right"}>Promised</th>
                    <th scope="col" className={thCls + " hidden sm:table-cell"}>Promised for</th>
                    <th scope="col" className={thCls + " hidden md:table-cell"}>Why it is here</th>
                    <th scope="col" className={thCls + " pr-0"}><span className="sr-only">Action</span></th>
                  </tr></thead>
                  <tbody>{missed.map((p) => {
                    const why = (p.expired_at && p.expired_at !== "") || isPromiseExpired(p.status, p.promised_date, todayISO) ? "Date passed — not paid" : "Marked missed";
                    return (
                      <tr key={p.id} className="[&>td]:align-middle">
                        <td className={tdCls + " pl-0"}><span className="flex items-center gap-3"><span className="max-sm:hidden"><Avatar name={p.shop_name ?? "—"} /></span><span className="min-w-0"><span className="block text-[0.98rem] font-semibold">{p.shop_name}</span><span className="block text-xs text-vault-muted sm:hidden">{p.invoice_number}</span></span></span></td>
                        <td className={tdCls + " hidden whitespace-nowrap text-vault-muted sm:table-cell"}>{p.invoice_number}</td>
                        <td className={`${tdCls} ${moneyCls} font-semibold`}>{formatTaka(p.amount)}<span className="block font-vaultbody text-xs font-normal text-vault-muted sm:hidden">by {formatDateBD(p.promised_date)}</span></td>
                        <td className={tdCls + " hidden whitespace-nowrap sm:table-cell"}>{formatDateBD(p.promised_date)}</td>
                        <td className={tdCls + " hidden text-vault-muted md:table-cell"}>{why}</td>
                        <td className={tdCls + " w-px whitespace-nowrap pr-0 text-right"}>{latePromises.some((l) => l.id === p.id) ? <PickButton id={p.id} label={`Update ${p.shop_name} ${p.invoice_number}`}>Update</PickButton> : null}</td>
                      </tr>);
                  })}</tbody>
                </table>
              </div>
            </Section>
          )}

          {planGroups.size > 0 && (
            <Card id="plans" title={`Instalment plans · ${planGroups.size}`}>
              <div className="-my-3 divide-y divide-hairline">
                {[...planGroups.entries()].map(([invoiceId, rows]) => {
                  const first = rows[0];
                  const total = rows.length;
                  const invoice = invoices.find((i) => i.id === invoiceId);
                  const hasLocked = promises.some((p) => p.invoice_id === invoiceId && p.status === "LOCKED" && !isPromiseExpired(p.status, p.promised_date, todayISO));
                  const next = rows.find((r) => r.status === "TO_ARRANGE");
                  return (
                    <div key={invoiceId} className="py-3">
                      <h3 className="text-sm font-semibold">{first.shop_name} · {first.invoice_number} — plan of {total}</h3>
                      <ul className="mt-1 text-sm">
                        {rows.map((r) => (
                          <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-1">
                            <span className="text-vault-muted">{r.plan_index} of {total}</span><b className="font-semibold tabular-nums">{formatTaka(r.amount)}</b><span>Due {formatDateBD(r.due_date)}</span>
                            <span className="text-vault-muted">{planStatusLabel[r.status] ?? r.status}</span>
                            {next && r.id === next.id && invoice?.status === "OPEN" && !hasLocked && <InstalmentPlanLock invoiceId={invoiceId} amount={r.amount} dueDate={r.due_date} />}
                          </li>))}
                      </ul>
                    </div>);
                })}
              </div>
            </Card>
          )}

          {ourOpen.length > 0 && <Section id="ours" tone="warn" title="What we promised shops" count={ourOpen.length}>
            {(
              <ul className="divide-y divide-hairline text-sm">{ourOpen.map((c) => (
                <li key={c.id} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-2.5">
                  <span className="min-w-0 flex-1 basis-64"><a className="font-semibold text-vault-gold hover:text-vault-goldsoft" href={`/dashboard/shops/${c.shop_id}#agreements`}>{c.shop_name}</a>
                    <span className="block">{DISTRIBUTOR_COMMITMENT_KINDS[c.kind as keyof typeof DISTRIBUTOR_COMMITMENT_KINDS] ?? c.kind} — {c.description}</span></span>
                  <span className="text-xs text-vault-muted">{c.assigned_name ? displayUsername(c.assigned_name) : "Nobody assigned"} · <span className={c.overdue ? "font-semibold text-[#a1261b]" : ""}>{c.overdue ? `Late — was due ${formatDateBD(c.due_date)}` : `Due ${formatDateBD(c.due_date)}`}</span></span></li>))}</ul>
            )}
          </Section>}

          {receipts.length + evidence.length > 0 && <Section id="receipts" tone="muted" title="Kept promises" count={receipts.length} actions={<span className="text-xs text-vault-muted">Voluntary · positive only · no score</span>}>
            {receipts.length === 0 ? <p className="text-sm text-vault-muted">No kept commitments yet.</p> : (
              <ul className="divide-y divide-hairline text-sm">
                {receipts.map((r) => (
                  <li key={r.code} className="flex flex-wrap items-center justify-between gap-x-6 py-2.5">
                    <span className="min-w-0 flex-1 basis-56"><b className="text-[0.98rem] font-semibold">{r.shop_name}</b> · {r.invoice_number}<span className="block font-mono text-xs text-vault-muted">#{r.code}</span></span>
                    <span className="tabular-nums"><b className="font-semibold">{formatTaka(r.amount)}</b> · {formatDateBD(r.promised_date)}</span>
                    <a href={`/receipts/verify?code=${r.code}`} className="inline-flex min-h-11 items-center font-semibold text-vault-gold hover:text-vault-goldsoft">Check →</a>
                  </li>))}
              </ul>
            )}
            {evidence.length > 0 && (
              <Disclosure className="mt-3" summary={`Agreement and payment evidence codes (${evidence.length})`}>
                <ul className="divide-y divide-hairline">{evidence.map((e) => <li key={e.code} className="flex flex-wrap items-center gap-x-2 py-1">{e.invoice_number} · {e.kind} · {formatTaka(e.amount)} · {e.provenance} · {e.environment} <a className="inline-flex min-h-9 items-center font-mono font-semibold text-vault-gold hover:text-vault-goldsoft" href={`/receipts/verify?code=${e.code}`}>{e.code}</a></li>)}</ul>
              </Disclosure>
            )}
          </Section>}
        <Disclosure summary="How promises and the weekly limit work">
          <p className="max-w-3xl">
            Discussion → <b>proposal</b> (staff record it after talking with the retailer, in Follow-up) → <b>the retailer answers</b> on their own link, or staff record the answer in person with the retailer present (staff-attested) → <b>confirmed commitment</b> → kept or missed.
            A commitment is never a payment: a bill goes down only when money is verified.
          </p>
          <p className="max-w-3xl">
            The retailer sets one weekly limit shared across every distributor they deal with; you see only your own commitments — never another distributor&apos;s promises, and never how much room is left. The limit figure itself is owner-only: the workspace owner can see it on the shop profile, other staff see only whether a proposal fits.
          </p>
        </Disclosure>
        </div>
          {lockedPromises.length + latePromises.length > 0 && <SideSheet id="deliveries" title="Update a promise" openOn="duemate:pick-commitment">
            <PromisePanel lockOptions={[]} lockedPromises={[...lockedPromises, ...latePromises]} showPropose={false} />
          </SideSheet>}

      </Page>
    </>
  );
}
