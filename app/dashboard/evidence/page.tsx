import type { ReactNode } from "react";
import { TopBar } from "../ui";
import { ActionLink, Card, Chip, Disclosure, Facts, Page, PageHeader, StatTile, WithRail, secondaryBtn, tableCls, thCls, tdCls, moneyCls, type Tone } from "../kit";
import { statusLabel } from "@/lib/dispute-labels";
import { dashboardSession } from "../tenant";
import { getInvoiceEvidence, searchInvoicesForEvidence } from "@/lib/evidence-db";
import type { BalanceEffect } from "@/lib/evidence";
import { formatTaka } from "@/lib/format";
import { formatDateBD, dhakaDateOf } from "@/lib/dates";
import { inputCls } from "@/lib/ui";
import { listRecentInvoices, listShops } from "@/lib/db";
import { canViewOfficeReports } from "@/lib/roles";
import { shopRecords } from "@/lib/shop-profile";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Invoice Resolution Evidence Timeline: one invoice, every canonical
// record behind its balance, in order. Read-only — this page explains
// the ledger, it never writes to it. Search is scoped to the signed-in
// workspace; another workspace's invoice number finds nothing here.

const EFFECT_LABEL: Record<BalanceEffect, string> = {
  original: "Original amount",
  reduces: "Reduces amount owed",
  restores: "Restores amount owed",
  pending: "Pending — not subtracted",
  none: "No balance change",
};

const EFFECT_TONE: Record<BalanceEffect, Tone> = { original: "info", reduces: "ok", restores: "stop", pending: "warn", none: "muted" };
/** Which record a line comes from, in words (it was the table's name). */
const SOURCE_WORDS: Record<string, string> = {
  invoices: "Bill", contact_events: "Contact record", field_visits: "Visit record", confirmations: "Retailer confirmation", promises: "Promise", deliveries: "Delivery record",
  disputes: "Dispute", payments: "Payment", cash_assignments: "Cash assignment", invoice_adjustments: "Credit note", allocation_reversals: "Reversal", invoice_events: "Bill change",
};
/** The evidence text is built with ISO dates; people read 22 Dec 2026. */
const natural = (text: string) => text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => formatDateBD(d)).replace(/([^.])\.\.(?=\s|$)/g, "$1.");

type SP = Promise<Record<string, string | undefined>>;

export default async function EvidencePage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const { distributorId, role } = await dashboardSession();
  if (!canViewOfficeReports(role)) return (<><TopBar section="evidence" hideTitle /><Page><PageHeader title="Balance explanation" sub="Only the owner or an accountant can open Balance explanation." /></Page></>);
  const q = (sp.q ?? "").trim().slice(0, 80);
  const invoiceNumber = (sp.invoice ?? "").trim().slice(0, 80);
  const result = invoiceNumber
    ? await getInvoiceEvidence(distributorId, invoiceNumber)
    : null;
  const matches = !result && q ? await searchInvoicesForEvidence(distributorId, q) : [];
  const s = result?.evidence.summary;
  // v0.26.0: confirmed cash for this shop that is not on any bill yet —
  // shown beside the invoice so it is never missing from the picture.
  const unallocated = result?.evidence.invoice.shopId ? (await shopRecords(distributorId, result.evidence.invoice.shopId)).unallocated : [];
  const inv = result?.evidence.invoice;
  // Landing state (no search yet): the most recent invoices in this
  // workspace, so the page is useful before anyone types — newest
  // first by creation (v0.27.2: this used to reverse the last
  // due-date page, which put the newest bill last or off the list);
  // an empty workspace gets the guided state below instead.
  const recent = !q && !invoiceNumber
    ? await (async () => {
        const rows = await listRecentInvoices(distributorId, 6);
        const shopName = new Map((await listShops(distributorId)).map((sh) => [sh.id, sh.name]));
        return {
          total: rows.length,
          rows: rows.map((i) => ({
            id: i.id,
            number: i.number,
            shopName: shopName.get(i.shop_id) ?? "",
            status: i.status,
            stillOwed: Math.max(0, Number(i.accounting_remainder ?? i.collectible ?? i.amount) - Number(i.written_off ?? 0)),
          })),
        };
      })()
    : null;

  const statusChip = (code: string) => <Chip tone={code === "SETTLED" ? "ok" : code === "OPEN" ? "info" : code === "DISPUTED" ? "stop" : "warn"}>{statusLabel(code)}</Chip>;
  const billLink = (number: string) => (
    <a className="inline-flex min-h-11 items-center whitespace-nowrap font-semibold text-vault-gold hover:text-vault-goldsoft sm:min-h-0" href={`/dashboard/evidence?invoice=${encodeURIComponent(number)}`}>{number}</a>
  );
  const th = (label: string, cls = "") => <th scope="col" className={`${thCls} ${cls}`}>{label}</th>;
  const money = (v: number, cls = ""): ReactNode => <td className={`${tdCls} ${moneyCls} ${cls}`}>{formatTaka(v)}</td>;
  const panel = "min-w-0 rounded-xl border border-hairline bg-surface shadow-card";

  return (
    <>
      <TopBar section="evidence" hideTitle />
      <Page>
        <PageHeader title="Balance explanation" sub="Every payment, credit note, promise and dispute behind one bill." />
        <Card title="Why is this amount still owed?" className="mt-5">
          <form className="flex flex-wrap items-end gap-3" method="get">
            <label className="w-full text-sm font-medium sm:w-96">
              Invoice number or shop
              <input name="q" defaultValue={q || invoiceNumber} placeholder="e.g. INV-218" className={inputCls + " mt-1"} />
            </label>
            <button className={`${secondaryBtn} w-full sm:w-auto`} type="submit">Search</button>
          </form>
          {q && !invoiceNumber && matches.length === 0 && <p role="status" className="mt-3 text-sm text-vault-muted">No invoice in your workspace matches “{q}”.</p>}
          {invoiceNumber && !result && (
            <p role="status" className="mt-3 text-sm text-vault-muted">No invoice “{invoiceNumber}” in your workspace. Check the number, or search by shop name.</p>
          )}
        </Card>

        {matches.length > 0 && (
          <section className={`${panel} mt-5 overflow-x-auto`} aria-label="Matching invoices">
            <table className={tableCls}>
              <caption className="sr-only">Invoices matching “{q}”</caption>
              <thead><tr>{th("Invoice", "!pl-4")}{th("Shop", "hidden sm:table-cell")}{th("Due", "hidden md:table-cell")}{th("Original", "hidden !text-right lg:table-cell")}{th("Verified", "hidden !text-right lg:table-cell")}{th("Credits", "hidden !text-right lg:table-cell")}{th("Still owed", "!text-right")}{th("Status", "!pl-6")}</tr></thead>
              <tbody>
                {matches.map((m) => (
                  <tr key={m.id}>
                    <td className={`${tdCls} !pl-4`}>{billLink(m.number)}<span className="block text-xs text-vault-muted sm:hidden">{m.shopName}</span></td>
                    <td className={`${tdCls} hidden sm:table-cell`}>{m.shopName}</td>
                    <td className={`${tdCls} hidden whitespace-nowrap md:table-cell`}>{formatDateBD(String(m.dueDate).slice(0, 10))}</td>
                    {money(m.amount, "hidden lg:table-cell")}{money(m.verifiedReceived, "hidden lg:table-cell")}{money(m.creditedTotal, "hidden lg:table-cell")}{money(m.stillOwed, "font-semibold")}
                    <td className={`${tdCls} !pl-6 text-vault-muted`}>{statusLabel(m.status)}{m.pendingCash > 0 ? <span className="block text-xs">{formatTaka(m.pendingCash)} cash waiting check</span> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {recent && (recent.total === 0 ? (
          <Card title="No invoices yet" className="mt-5 max-w-2xl">
            <p className="text-sm leading-relaxed text-vault-muted">Once a shop and an invoice exist, every payment, promise and dispute behind the balance shows here as one timeline.</p>
            <p className="mt-3"><ActionLink primary href="/dashboard/add-records">Add records</ActionLink></p>
          </Card>
        ) : (
          <WithRail className="mt-5" rail={
            <Card title="How to read a timeline">
              <dl className="space-y-3 text-sm">
                {[
                  ["Promised is not received", "A promise counts only once the money is verified."],
                  ["Confirmed is not paid", "The retailer agreed the amount; the balance does not move."],
                  ["A dispute pauses the whole bill", "No part of it is asked for until a person decides."],
                ].map(([title, body]) => (
                  <div key={title}><dt className="font-semibold">{title}</dt><dd className="mt-0.5 leading-relaxed text-vault-muted">{body}</dd></div>
                ))}
              </dl>
            </Card>
          }>
            <section className={panel} aria-labelledby="recent-h">
              <header className="border-b border-hairline px-4 py-3"><h2 id="recent-h" className="text-[0.95rem] font-semibold">Recent invoices</h2></header>
              <table className={tableCls}>
                <caption className="sr-only">The newest invoices and what is still owed</caption>
                <thead><tr>{th("Invoice", "!pl-4")}{th("Shop", "hidden sm:table-cell")}{th("Still owed", "!text-right")}{th("Status", "!pl-6")}</tr></thead>
                <tbody>
                  {recent.rows.map((r) => (
                    <tr key={r.id}>
                      <td className={`${tdCls} !pl-4`}>{billLink(r.number)}<span className="block text-xs text-vault-muted sm:hidden">{r.shopName}</span></td>
                      <td className={`${tdCls} hidden sm:table-cell`}>{r.shopName}</td>
                      {money(r.stillOwed, "font-semibold")}
                      <td className={`${tdCls} !pl-6 text-vault-muted`}>{statusLabel(r.status)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </WithRail>
        ))}

        {result && s && inv && (
          <>
            <section className="mt-6" aria-labelledby="bill-h">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h2 id="bill-h" className="text-lg font-semibold">{inv.number} · {inv.shopName}</h2>
                {statusChip(inv.status)}
                <span className="text-sm text-vault-muted">Due {formatDateBD(String(inv.dueDate).slice(0, 10))}{inv.originalDueDate && inv.originalDueDate !== inv.dueDate ? ` (moved from ${formatDateBD(String(inv.originalDueDate).slice(0, 10))} because the delivery was late)` : ""}</span>
              </div>
              {s.anomalies.length > 0 && (
                <div role="alert" className="mt-3 rounded-lg border border-[#f0c1ba] bg-[#fdf1ef] px-4 py-3 text-sm text-[#7c1f15]">
                  <p className="font-semibold">Needs review — these records do not add up. Nothing was changed automatically.</p>
                  <ul className="mt-1 list-disc pl-5">{s.anomalies.map((a) => <li key={a}>{a}</li>)}</ul>
                  <a className="mt-1 inline-flex min-h-11 items-center font-semibold text-[#7c1f15]" href="/dashboard/settlement#verify">Open Payments to review →</a>
                </div>
              )}
              {/* The sum, left to right: original, less what was verified, less credits. */}
              <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatTile label="Original amount" value={formatTaka(s.original)} />
                <StatTile label="Verified received" value={`− ${formatTaka(s.verifiedReceived)}`} />
                <StatTile label="Approved credit notes" value={`− ${formatTaka(s.approvedCredits)}`} hint={s.writtenOff > 0 ? `and ${formatTaka(s.writtenOff)} written off` : undefined} />
                <StatTile label="Still owed" value={`= ${formatTaka(s.stillOwed)}`} tone={s.stillOwed > 0 ? "warn" : "ok"} />
              </div>
              {(inv.status !== "OPEN" || s.anomalies.length > 0) && <p className="mt-2 text-sm text-vault-muted">{s.explanation.replace(inv.status, statusLabel(inv.status))}</p>}
            </section>

            <WithRail className="mt-5" rail={<>
              <Card title="Not in the balance">
                <Facts rows={[
                  ["Promised, not received", `${formatTaka(s.promisedOpen)} (${s.promisedOpenCount} open)`],
                  ["Pending cash", formatTaka(s.pendingCash)],
                  ["Pending credit notes", formatTaka(s.pendingCredits)],
                  ["Reversed", `${formatTaka(s.reversedTotal)} (${s.reversedCount})`],
                ]} />
                <ul className="mt-3 space-y-1.5 border-t border-hairline pt-3 text-xs leading-relaxed text-vault-muted">
                  {s.notCounted.map((line) => <li key={line}>{line}</li>)}
                  {!s.creditsMatchRecorded && (
                    <li className="font-semibold text-[#7c1f15]">
                      Cross-check: approved credit notes total {formatTaka(s.approvedCredits)} but the
                      invoice records {formatTaka(s.recordedCreditedTotal)} in credits — investigate
                      before relying on either figure.
                    </li>
                  )}
                </ul>
              </Card>
              <Card title="Promises on this bill">
                <Facts rows={[["Promised in total", formatTaka(s.promisedTotal)], ["Kept", s.keptPromises], ["Broken", s.brokenPromises]]} />
              </Card>
              {unallocated.length > 0 && (
                <p className="rounded-xl border border-[#ecd894] bg-[#fdf6e2] px-4 py-3 text-sm text-[#5c4200]">
                  {inv.shopName} also has <b>{formatTaka(unallocated.reduce((t, u) => t + u.unallocated, 0))}</b> of confirmed cash not yet applied to any bill.
                  It is not counted on this invoice until the owner assigns it. <a className="inline-flex min-h-11 items-center font-semibold" href={`/dashboard/settlement?cash=${unallocated[0].id}`}>Assign it →</a>
                </p>
              )}
            </>}>
              <section className={panel} aria-labelledby="timeline-h">
                <header className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-4 py-3">
                  <h2 id="timeline-h" className="text-[0.95rem] font-semibold">Timeline</h2>
                  <span className="text-xs text-vault-muted">Oldest first · from the original records, never a second ledger</span>
                </header>
                {result.truncated && (
                  <p className="border-b border-hairline px-4 py-2 text-sm text-vault-muted">This invoice has more records than one page shows; the timeline is cut short and the totals cover the records shown.</p>
                )}
                {/* v0.28.0: a row that moved the balance (or is waiting) shows its
                    chip and its text; the others keep their text one tap away. */}
                <ol className="divide-y divide-hairline">
                  {result.evidence.timeline.map((e) => (
                    <li key={e.key} className="grid gap-x-4 px-4 py-2.5 sm:grid-cols-[6.5rem_minmax(0,1fr)_auto]">
                      <p className="text-xs leading-6 text-vault-muted">{formatDateBD(dhakaDateOf(e.at))}</p>
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold leading-6">{natural(e.title)}</h3>
                        {e.effect === "none"
                          ? <Disclosure summary={SOURCE_WORDS[e.source] ?? "Details"}><p className="max-w-3xl">{natural(e.detail)}</p></Disclosure>
                          : <p className="max-w-3xl text-sm leading-relaxed text-vault-muted">{natural(e.detail)}</p>}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 sm:mt-0 sm:flex-col sm:items-end sm:gap-1">
                        {e.effect === "none" ? <span className="text-xs leading-6 text-vault-muted">{EFFECT_LABEL[e.effect]}</span> : <Chip tone={EFFECT_TONE[e.effect]}>{EFFECT_LABEL[e.effect]}</Chip>}
                        {e.balanceAfter !== null && <span className="text-xs text-vault-muted">owed after <b className="font-semibold tabular-nums text-vault-ink">{formatTaka(e.balanceAfter)}</b></span>}
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
            </WithRail>
          </>
        )}
      </Page>
    </>
  );
}
