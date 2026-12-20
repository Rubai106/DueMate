import { cardCls, Kicker, TopBar } from "../ui";
import { dashboardSession } from "../tenant";
import { captureSnapshot, closeOutReport } from "@/lib/intelligence-db";
import { canExport, canViewOfficeReports } from "@/lib/roles";
import { formatTaka } from "@/lib/format";
import { inputCls, ghostBtn } from "@/lib/ui";
import { dhakaToday } from "@/lib/api-helpers";
import { isRealCalendarDate } from "@/lib/importRows";
import { intelligenceStrings } from "@/lib/intelligence-i18n";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Period close-out (accountant view): opening -> movements -> closing
// for a chosen period, with the discrepancy shown plainly. Opening
// and actual closing come from dated snapshots; a missing snapshot
// is unknown, never reconstructed. Pending cash/credits are shown,
// not subtracted; write-offs are not collections.
type SP = Promise<Record<string, string | undefined>>;

function humanTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true }) + " (Dhaka)";
}

function addDays(iso: string, days: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export default async function CloseOutPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const t = intelligenceStrings("en");
  const { distributorId, role } = await dashboardSession();
  if (!canViewOfficeReports(role)) return (<><TopBar section="close-out" /><p className="m-7 rounded-md border border-hairline bg-vault-panel px-4 py-3 text-sm">Only the owner or an accountant can open Close-out & export.</p></>);
  const today = dhakaToday();
  // v0.26.0: a period the owner asked for is either used exactly or
  // refused — never silently swapped for "the last 30 days" with the
  // summary and downloads still on screen (that read as if the reversed
  // range had been accepted). Default (no dates given): last 30 days.
  const asked = Boolean(sp.from || sp.to);
  const fromOk = !sp.from || isRealCalendarDate(sp.from), toOk = !sp.to || isRealCalendarDate(sp.to);
  const to = sp.to && toOk ? sp.to : today;
  const from = sp.from && fromOk ? sp.from : addDays(to, -30);
  const dateError = !fromOk || !toOk
    ? "Enter both dates as real calendar dates in yyyy-mm-dd form (for example 2026-12-01)."
    : from > to ? `The start date (${from}) is after the end date (${to}). Swap them — the start must come first.`
    : from === to ? `Start and end are the same day (${from}). A close-out period needs the start before the end.`
    : to > today ? `The end date (${to}) is in the future. Choose today (${today}) or earlier.`
    : null;
  if (asked && dateError) {
    return (
      <>
        <TopBar section="close-out" />
        <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
          <section className={cardCls} aria-label={t.closeOutTitle}>
            <h2 className="font-vault text-[1.15rem] font-semibold">{t.closeOutTitle}</h2>
            <p role="alert" className="mt-3 rounded-lg border border-red-400/50 bg-red-50 px-3 py-2 text-sm text-[#b3261e]">{dateError} No summary or export was produced.</p>
            <PeriodForm t={t} from={sp.from ?? ""} to={sp.to ?? ""} />
          </section>
        </div>
      </>
    );
  }
  // Closing on today: capture today's snapshot first (owner/
  // accountant visit, same as the ageing page) so actual closing
  // is a real dated figure, not a reconstruction.
  if (canExport(role) && to === today && distributorId > 0) {
    try { await captureSnapshot(distributorId, today, "opportunistic", { refresh: true }); } catch { /* report still renders, closing unknown */ }
  }
  const r = await closeOutReport(distributorId, from, to);
  const money = (v: number | null) => (v === null ? t.unknown : formatTaka(v));
  const rows: { label: string; value: string; note?: string }[] = [
    { label: t.opening, value: money(r.opening),
      note: r.opening === null
        ? `No snapshot on ${from}${r.openingSnapshotDate ? ` (latest before: ${r.openingSnapshotDate})` : ""} — opening stays unknown.`
        : `Snapshot ${r.openingSnapshotDate}` },
    { label: t.newInvoices, value: money(r.newInvoices) },
    { label: t.verifiedAllocations, value: money(r.verifiedAllocations) },
    { label: t.approvedCredits, value: money(r.approvedCredits) },
    { label: t.reversals, value: money(r.reversals) },
    { label: t.writeOffs, value: money(r.writeOffs) },
    { label: t.pendingCash, value: money(r.pendingCash), note: r.pendingCash === null ? `No snapshot on ${to}.` : undefined },
    { label: t.pendingCredits, value: money(r.pendingCredits) },
    { label: t.expectedClosing, value: money(r.expectedClosing),
      note: r.expectedClosing === null ? "Needs a known opening." : undefined },
    { label: t.actualClosing, value: money(r.actualClosing),
      note: r.actualClosing === null
        ? `No snapshot on ${to}${r.closingSnapshotDate ? ` (latest before: ${r.closingSnapshotDate})` : ""}.`
        : `Snapshot ${r.closingSnapshotDate}` },
    { label: t.discrepancy, value: money(r.discrepancy),
      note: r.discrepancy === null ? "Shown only when opening and actual closing are both known."
        : r.reconciles ? "Reconciles exactly." : "Does not reconcile — investigate before relying on this period." },
    { label: t.unallocated, value: money(r.unallocated), note: "Current figure, as of today." },
    { label: t.disputes, value: money(r.disputedOutstanding), note: `${r.openDisputes} open dispute${r.openDisputes === 1 ? "" : "s"} now.` },
    { label: "Held at closing (allocation/delivery review, retailer hold)", value: money(r.heldOutstanding),
      note: "Included in opening/closing totals — held money is shown, never hidden." },
    { label: "Snapshot capture times", value: `${humanTime(r.openingCapturedAt)} → ${humanTime(r.closingCapturedAt)}`,
      note: "Movements are counted between these exact capture times; a payment after the closing capture belongs to the next period." },
    { label: "Status transitions (net)", value: money(r.statusTransitionNet),
      note: r.closingBreakdown ? `Closing split — undisputed ${formatTaka(r.closingBreakdown.undisputed)}, disputed ${formatTaka(r.closingBreakdown.disputed)}, held ${formatTaka(r.closingBreakdown.held)}, in review ${formatTaka(r.closingBreakdown.inReview)}. Disputes/holds move money inside the total, not out of it.` : undefined },
  ];
  const download = (format: string) => `/api/close-out?from=${from}&to=${to}&format=${format}`;
  return (
    <>
      <TopBar section="close-out" />
      <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
        <section className={cardCls} aria-label={t.closeOutTitle}>
          <Kicker>{t.closeOutTitle} · {from} → {to} (Asia/Dhaka)</Kicker>
          <h2 className="mt-2 font-vault text-[1.15rem] font-semibold">{t.closeOutTitle}</h2>
          <p className="mt-1 max-w-3xl text-sm text-vault-muted">{t.closeOutIntro}</p>
          <PeriodForm t={t} from={from} to={to} downloads={canExport(role) ? { csv: download("csv"), json: download("json") } : null} />
          {!canExport(role) && (
            <p className="mt-3 text-sm text-vault-muted" role="note">
              Downloads are for the owner or an accountant. The figures above are read-only for your role.
            </p>
          )}
          <div className="mt-5 overflow-x-auto">
            <table data-numeric="true" className="w-full text-sm">
              <caption className="sr-only">{t.closeOutTitle}: {from} to {to}</caption>
              <thead className="text-left text-xs text-vault-muted">
                <tr><th scope="col" className="py-2">Figure</th><th scope="col">Amount</th><th scope="col" className="hidden sm:table-cell">Note</th></tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.label} className="border-t border-hairline">
                    <th scope="row" className="py-2 pr-3 text-left font-medium">{row.label}{row.note && <span className="block text-xs font-normal text-vault-muted sm:hidden">{row.note}</span>}</th>
                    <td className="py-2 pr-3 font-mono [overflow-wrap:anywhere]">{row.value}</td>
                    <td className="hidden py-2 text-vault-muted sm:table-cell">{row.note ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 max-w-3xl text-xs leading-relaxed text-vault-muted">
            Movements count records dated after {from} up to and including {to} (Dhaka dates).
            Verified allocations are the only collections here — promises, pending cash and
            write-offs are never counted as money received.
          </p>
        </section>
      </div>
    </>
  );
}

function PeriodForm({ t, from, to, downloads }: { t: ReturnType<typeof intelligenceStrings>; from: string; to: string; downloads?: { csv: string; json: string } | null }) {
  const link = "inline-flex min-h-11 items-center px-2 text-sm font-semibold text-vault-gold hover:text-vault-goldsoft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold";
  return (
    <form className="mt-4 flex flex-wrap items-end gap-3" method="get">
      <div>
        <label htmlFor="close-from" className="text-sm">{t.periodFrom} (yyyy-mm-dd)</label>
        <input id="close-from" name="from" type="text" inputMode="numeric" placeholder="yyyy-mm-dd" pattern="\d{4}-\d{2}-\d{2}" defaultValue={from}
          className={inputCls + " mt-1 min-h-11"} />
      </div>
      <div>
        <label htmlFor="close-to" className="text-sm">{t.periodTo} (yyyy-mm-dd)</label>
        <input id="close-to" name="to" type="text" inputMode="numeric" placeholder="yyyy-mm-dd" pattern="\d{4}-\d{2}-\d{2}" defaultValue={to}
          className={inputCls + " mt-1 min-h-11"} />
      </div>
      <button className={ghostBtn + " min-h-11"} type="submit">{t.applyPeriod}</button>
      {downloads && (<>
        <a className={link} href={downloads.csv} download>{t.downloadCsv}</a>
        <a className={link} href={downloads.json} download>{t.downloadJson}</a>
      </>)}
    </form>
  );
}
