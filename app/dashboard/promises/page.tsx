import { listInstalmentPlans, listInvoices, listPromises, listReceipts, netFace, recentEvidence } from "@/lib/db";
import { coverageOfBills, promiseFacts } from "@/lib/promises-view";
import { evidenceSummary } from "@/lib/delivery-evidence";
import PromisePanel from "../../PromisePanel";
import PromiseBoard from "../../PromiseBoard";
import { listProposals, listDistributorCommitments, DISTRIBUTOR_COMMITMENT_KINDS } from "@/lib/commitments";
import InstalmentPlanLock from "../../InstalmentPlanLock";
import { TopBar } from "../ui";
import { dashboardDistributorId } from "../tenant";
import { formatDateBD, dhakaTodayISO, isPromiseExpired } from "@/lib/dates";
import { formatTaka } from "@/lib/format";
import { displayUsername } from "@/lib/ui";
import { addDaysISO } from "@/lib/rules";
import { dayWords } from "@/lib/day-words";
import { Card, Chip, Disclosure, Page, PageHeader, Section, type Tone } from "../kit";
import SideSheet from "../SideSheet";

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
  const [evidence, invoices, promises, receipts, plans, awaiting, ourOpen] = await Promise.all([
    recentEvidence(distributorId), listInvoices(distributorId), listPromises(distributorId), listReceipts(distributorId),
    listInstalmentPlans(distributorId),
    // v0.24.0 — both sides of the agreement on one page.
    listProposals(distributorId, { open: true, limit: 100 }), listDistributorCommitments(distributorId, { open: true, limit: 100 }),
  ]);
  // v0.17.0, F-01: the Dhaka date, so an expired promise reads
  // expired on this page even before the startup job persists it.
  const todayISO = dhakaTodayISO();
  const invoiceById = new Map(invoices.map((i) => [i.id, i]));
  // Outstanding balance (v0.11.16): the invoice amount net of approved credit
  // notes, minus matched payments (allocated_total is their sum).
  const owes = (invoiceId: number): number | null => {
    const invoice = invoiceById.get(invoiceId);
    return invoice ? Math.max(0, netFace(invoice) - Number(invoice.allocated_total ?? 0)) : null;
  };
  // v0.17.0, F-01: an expired promise is not locked — it reads in the
  // history below, and the panel cannot close it (a paid-late promise closes
  // through settlement, as KEPT).
  const locked = promises.filter((p) => p.status === "LOCKED" && !isPromiseExpired(p.status, p.promised_date, todayISO))
    .sort((a, b) => a.promised_date.localeCompare(b.promised_date) || a.id - b.id);
  // Broken promises — the history (v0.17.0, F-01): promises that did not get
  // kept. An expired promise (persisted BROKEN with expired_at, or a
  // still-LOCKED row whose date has passed) reads
  // "Expired — date passed, unpaid"; a manually broken one reads "Marked missed". Expired counts as
  // broken for queue trust, and re-locking is allowed.
  const brokenPromises = promises.filter((p) => p.status === "BROKEN" || isPromiseExpired(p.status, p.promised_date, todayISO))
    .sort((a, b) => b.promised_date.localeCompare(a.promised_date) || b.id - a.id);
  // The latest 50, and always every one in the days the strip shows.
  const stripFrom = addDaysISO(todayISO, -7);
  const missed = brokenPromises.filter((p, i) => i < 50 || p.promised_date >= stripFrom);
  // v0.28.0 (F9): our own late delivery can still be recorded after the
  // date passed. Only the bill's newest promise, and only on an open bill.
  const newest = new Map<number, number>();
  for (const p of promises) newest.set(p.invoice_id, Math.max(p.id, newest.get(p.invoice_id) ?? 0));
  const late = missed.filter((p) => ((p.status === "BROKEN" && !!p.expired_at) || isPromiseExpired(p.status, p.promised_date, todayISO))
    && newest.get(p.invoice_id) === p.id && ["OPEN", "DELIVERY_REVIEW"].includes(invoiceById.get(p.invoice_id)?.status ?? ""));

  // One query each for rules and deliveries. Verified money behind a promise
  // only matters once it can be closed (its day came, or the bill is paid).
  const [facts, covered] = await Promise.all([
    promiseFacts(distributorId, [...locked, ...late]),
    coverageOfBills(locked.filter((p) => (p.promised_date <= todayISO || owes(p.invoice_id) === 0) && Number(invoiceById.get(p.invoice_id)?.allocated_total ?? 0) > 0).map((p) => p.invoice_id)),
  ]);
  const toRow = (p: (typeof promises)[number], expired = false) => {
    const rule = facts.ruleOf(p.shop_id), closable = p.promised_date <= todayISO || owes(p.invoice_id) === 0;
    // Delivery evidence (v0.15.0, Batch 4, audit J-P1-11): the latest
    // delivery for this promise — its structured note, its photo reference,
    // or the honest flag that nothing was recorded.
    const delivery = facts.deliveries.get(p.id);
    const summary = delivery ? evidenceSummary(delivery) : null;
    return {
      id: p.id,
      label: `${p.shop_name} · ${p.invoice_number} · ${formatTaka(p.amount)}`,
      shopId: p.shop_id,
      promisedDate: p.promised_date,
      originalPromisedDate: p.original_promised_date ?? null,
      deliveryLateDays: p.delivery_late_days,
      ruleShiftPerLateDay: rule.shiftPerLateDay,
      ruleMaxShiftDays: rule.maxShiftDays,
      amount: p.amount,
      covered: closable ? covered.get(p.id) ?? 0 : undefined,
      expired,
      outstanding: owes(p.invoice_id) ?? p.amount,
      invoiceNumber: p.invoice_number ?? "",
      shopName: p.shop_name ?? "",
      deliveryId: delivery?.id ?? null,
      deliveryEvidenceText: summary?.text ?? "",
      deliveryHasPhoto: summary?.hasPhoto ?? false,
      deliveryHasEvidence: summary !== null && summary.kind !== "none",
    };
  };
  const lockedPromises = locked.map((p) => toRow(p));
  const latePromises = late.map((p) => toRow(p, true));

  // Instalment plans (v0.14.0, Batch 3, audit J-P1-02): the full
  // schedule a retailer picked, stored when the first instalment
  // locked. Only the LOCKED row is a promise — the TO_ARRANGE rows
  // are a plan, labelled as such, never as locked promises.
  const planGroups = new Map<number, typeof plans>();
  for (const p of plans) {
    const arr = planGroups.get(p.invoice_id) ?? [];
    arr.push(p);
    planGroups.set(p.invoice_id, arr);
  }
  const PLAN_STATUS: Record<string, [string, Tone]> = {
    TO_ARRANGE: ["Not agreed yet", "muted"], LOCKED: ["Agreed", "info"], KEPT: ["Paid", "ok"], BROKEN: ["Missed", "stop"], CLOSED: ["Bill settled", "ok"],
  };
  const receiptRows = receipts.map((r) => (
    <li key={r.code} className="flex flex-wrap items-center justify-between gap-x-6 py-2.5">
      <span className="min-w-0 flex-1 basis-56"><b className="text-[0.98rem] font-semibold">{r.shop_name}</b> · {r.invoice_number}<span className="block text-[0.85rem] text-vault-muted">Receipt {r.code}</span></span>
      <span className="tabular-nums"><b className="font-semibold">{formatTaka(r.amount)}</b> · {formatDateBD(r.promised_date)}</span>
      <a href={`/receipts/verify?code=${r.code}`} className="inline-flex min-h-11 items-center font-semibold text-vault-gold hover:text-vault-goldsoft">Check →</a>
    </li>));
  return (
    <>
      <TopBar section="commitments" hideTitle />
      <Page>
        <PageHeader title="Promises to pay" sub="Dates shops agreed to pay. A promise is not a payment." />
        <div className="mt-6 grid gap-10">
          <PromiseBoard today={todayISO} agreed={lockedPromises} missedTotal={brokenPromises.length}
            waiting={awaiting.map((p) => ({ id: p.id, shopId: p.shop_id, shopName: p.shop_name, invoiceNumber: p.invoice_number, amount: Number(p.amount), outstanding: owes(p.invoice_id),
              date: p.promised_date, proposedBy: p.proposed_by, retailerSaidYes: p.retailer_said_yes, channel: p.channel, recordedBy: p.recorded_by_name, createdAt: new Date(p.created_at).toISOString() }))}
            missed={missed.map((p) => ({ id: p.id, shopId: p.shop_id, shopName: p.shop_name ?? "", invoiceNumber: p.invoice_number ?? "", amount: p.amount, promisedDate: p.promised_date,
              outstanding: owes(p.invoice_id), marked: !p.expired_at && !isPromiseExpired(p.status, p.promised_date, todayISO),
              update: latePromises.some((l) => l.id === p.id), followUp: invoiceById.get(p.invoice_id)?.status === "OPEN" ? p.invoice_id : null }))} />

          {planGroups.size > 0 && (
            <Card id="plans" title={`Instalment plans · ${planGroups.size}`}>
              <div className="-my-3 divide-y divide-hairline">
                {[...planGroups.entries()].map(([invoiceId, rows]) => {
                  const first = rows[0];
                  const total = rows.length;
                  const invoice = invoiceById.get(invoiceId);
                  const hasLocked = promises.some((p) => p.invoice_id === invoiceId && p.status === "LOCKED" && !isPromiseExpired(p.status, p.promised_date, todayISO));
                  const next = rows.find((r) => r.status === "TO_ARRANGE");
                  return (
                    <div key={invoiceId} className="py-3">
                      <h3 className="text-sm font-semibold">{first.shop_name} · {first.invoice_number} — plan of {total}</h3>
                      <ol className="mt-2 grid gap-2 sm:grid-cols-[repeat(auto-fit,minmax(13rem,1fr))]">
                        {rows.map((r) => { const [word, tone] = PLAN_STATUS[r.status] ?? [r.status, "muted"]; return (
                          <li key={r.id} className="rounded-xl border border-hairline p-3 text-sm">
                            <span className="flex items-center justify-between gap-2 text-vault-muted">{r.plan_index} of {total}<Chip tone={tone}>{word}</Chip></span>
                            <b className="mt-1 block font-mono text-[1.05rem] font-semibold tabular-nums">{formatTaka(r.amount)}</b><span className="block pb-1 text-vault-muted">by {formatDateBD(r.due_date)}</span>
                            {next && r.id === next.id && invoice?.status === "OPEN" && !hasLocked && <InstalmentPlanLock invoiceId={invoiceId} amount={r.amount} dueDate={r.due_date} />}
                          </li>); })}
                      </ol>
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
                  <span className="text-[0.85rem] text-vault-muted">{c.assigned_name ? displayUsername(c.assigned_name) : "Nobody assigned"} · <span className={c.overdue ? "font-semibold text-[#a1261b]" : ""}>{c.overdue ? `${dayWords(c.due_date, todayISO)} — was due ${formatDateBD(c.due_date)}` : `Due ${dayWords(c.due_date, todayISO)}, ${formatDateBD(c.due_date)}`}</span></span></li>))}</ul>
            )}
          </Section>}

          {receipts.length + evidence.length > 0 && <Section id="receipts" tone="ok" title="Kept promises" count={receipts.length}>
            {receipts.length === 0 ? <p className="text-sm text-vault-muted">No kept commitments yet.</p> : (
              <>
                <ul className="divide-y divide-hairline text-sm">{receiptRows.slice(0, 8)}</ul>
                {receiptRows.length > 8 && <details><summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-vault-gold hover:text-vault-goldsoft">All {receiptRows.length} kept promises</summary>
                  <ul className="divide-y divide-hairline border-t border-hairline text-sm">{receiptRows.slice(8)}</ul></details>}
              </>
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
          <p className="max-w-3xl">A kept promise gives the shop a receipt it may show to others. Voluntary · positive only · no score.</p>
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
