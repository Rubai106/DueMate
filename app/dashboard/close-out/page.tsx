import { Fragment } from "react";
import { TopBar } from "../ui";
import { Card, Disclosure, Facts, moneyCls, Page, PageHeader, primaryBtn, secondaryBtn, StatTile, tableCls, tdCls, thCls, tilesCls } from "../kit";
import { dashboardSession } from "../tenant";
import { captureSnapshot, closeOutReport } from "@/lib/intelligence-db";
import { canExport, canViewOfficeReports } from "@/lib/roles";
import { formatTaka } from "@/lib/format";
import { dhakaToday } from "@/lib/api-helpers";
import { formatDateBD } from "@/lib/dates";
import { addDaysISO, isISODate, periodProblem } from "@/lib/date-input";
import { intelligenceStrings } from "@/lib/intelligence-i18n";
import { DateRange } from "../../DateFields";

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
  return d.toLocaleString("en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });
}

/** "Reversals in period (debt restored)" → the name, and the note beside it. */
function nameAndNote(label: string): [string, string] {
  const m = /^(.*?) \((.*)\)$/.exec(label);
  return m ? [m[1], m[2]] : [label, ""];
}

export default async function CloseOutPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const t = intelligenceStrings("en");
  const { distributorId, role } = await dashboardSession();
  if (!canViewOfficeReports(role)) return (<><TopBar section="close-out" hideTitle /><Page><PageHeader title={t.closeOutTitle} sub="Only the owner or an accountant can open Daily totals & export." /></Page></>);
  const today = dhakaToday();
  // v0.26.0: a period the owner asked for is either used exactly or
  // refused — never silently swapped for "the last 30 days" with the
  // summary and downloads still on screen (that read as if the reversed
  // range had been accepted). Default (no dates given): last 30 days.
  // v0.28.0: the rule and its wording live in periodProblem, shared with the
  // date fields, so the page and the form can never disagree.
  const asked = Boolean(sp.from || sp.to);
  const to = sp.to || today;
  const from = sp.from || (isISODate(to) ? addDaysISO(to, -30) : "");
  const dateError = periodProblem(from, to, today);
  const period = (
    <Card>
      <form method="get">
        <DateRange key={`${from}_${to}`} from={sp.from ?? from} to={sp.to ?? to} today={today} idPrefix="close" strict presets
          fromLabel="Opening date" toLabel="Closing date">
          <button className={primaryBtn} type="submit">{t.applyPeriod}</button>
        </DateRange>
      </form>
    </Card>
  );
  // The date fields say what is wrong, next to the dates; this page says what
  // that means: no figures and no download.
  if (asked && dateError) {
    return (
      <>
        <TopBar section="close-out" hideTitle />
        <Page>
          <PageHeader title={t.closeOutTitle} sub="Opening to closing for one period, from real records only." />
          <div className="mt-5 grid gap-4">
            <p role="alert" className="rounded-lg border border-[#f0c1ba] bg-[#fdf1ef] px-4 py-3 text-sm text-[#7c1f15]"><b className="font-semibold">No summary or export was produced.</b> Correct the dates below.</p>
            {period}
          </div>
        </Page>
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
  const D = formatDateBD;
  const money = (v: number | null) => (v === null ? "Unknown" : formatTaka(v));
  const missing = (date: string, latest: string | null) => `No snapshot on ${D(date)}${latest ? `; latest before is ${D(latest)}` : ""}`;
  type Row = { label: string; value: number | null; sign?: "+" | "−"; note?: string; strong?: boolean };
  const groups: { title: string; note: string; rows: Row[] }[] = [
    { title: "Movements in the period", note: "Opening + these = expected closing", rows: [
      { label: t.newInvoices, value: r.newInvoices, sign: "+" },
      { label: t.verifiedAllocations, value: r.verifiedAllocations, sign: "−", note: "The only collections in this report" },
      { label: t.approvedCredits, value: r.approvedCredits, sign: "−" },
      { label: t.reversals, value: r.reversals, sign: "+" },
      { label: t.writeOffs, value: r.writeOffs, sign: "−" },
      { label: "Status transitions (net)", value: r.statusTransitionNet, note: "Disputes and holds move money inside the total, not out of it" },
      { label: t.expectedClosing, value: r.expectedClosing, strong: true, note: r.expectedClosing === null ? "Needs a known opening" : undefined },
    ] },
    { title: "Waiting, not counted", note: "Shown, never subtracted", rows: [
      { label: t.pendingCash, value: r.pendingCash, note: r.pendingCash === null ? `No snapshot on ${D(to)}` : undefined },
      { label: t.pendingCredits, value: r.pendingCredits, note: r.pendingCredits === null ? `No snapshot on ${D(to)}` : undefined },
      { label: t.unallocated, value: r.unallocated, note: "Current figure, as of today" },
    ] },
  ];
  const figures = (g: (typeof groups)[number]) => (
          <section aria-label={g.title} className="min-w-0 overflow-x-auto rounded-2xl border border-hairline bg-surface">
            <table className={tableCls}>
              <caption className="sr-only">{g.title}: {D(from)} to {D(to)}</caption>
              <thead className="sr-only"><tr><th scope="col">Figure</th><th scope="col">Amount</th></tr></thead>
                <tbody>
                  <tr><th scope="rowgroup" colSpan={2} className={`${thCls} !px-4`}><span className="text-vault-ink">{g.title}</span><span className="ml-2 font-normal">{g.note}</span></th></tr>
                  {g.rows.map((row) => {
                    const [name, extra] = nameAndNote(row.label);
                    const notes = [extra, row.note].filter((x): x is string => Boolean(x));
                    return (
                      <tr key={row.label} className={row.strong ? "bg-[#f7f9f8] font-semibold" : ""}>
                        <th scope="row" className={`${tdCls} !px-4 text-left [overflow-wrap:anywhere] ${row.strong ? "font-semibold" : "font-medium"}`}>{name}
                          {notes.length > 0 && <span className="block text-xs font-normal text-vault-muted">{notes.map((x, i) => <Fragment key={x}>{i > 0 && " · "}{i === 0 ? x.charAt(0).toUpperCase() + x.slice(1) : x}</Fragment>)}</span>}
                        </th>
                        <td className={`${tdCls} ${moneyCls} whitespace-nowrap !px-4 align-middle ${row.value === null ? "text-vault-muted" : ""}`}>{row.sign && row.value ? `${row.sign} ` : ""}{money(row.value)}</td>
                      </tr>
                    );
                  })}
                </tbody>
            </table>
          </section>
  );
  const download = (format: string) => `/api/close-out?from=${from}&to=${to}&format=${format}`;
  return (
    <>
      <TopBar section="close-out" hideTitle />
      <Page>
        <PageHeader title={t.closeOutTitle} sub="What was owed at the start, what moved, what is owed now" />
        <div className="mt-5">{period}</div>

        <div className="mb-3 mt-6 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{D(from)} to {D(to)}</h2>
          {canExport(role) ? (
            <div className="flex flex-wrap gap-2">
              <a className={secondaryBtn} href={download("csv")} download>{t.downloadCsv}</a>
              <a className={secondaryBtn} href={download("json")} download>{t.downloadJson}</a>
            </div>
          ) : (
            <p className="text-sm text-vault-muted" role="note">
              Downloads are for the owner or an accountant. The figures are read-only for your role.
            </p>
          )}
        </div>
        <div className={tilesCls}>
          <StatTile label={t.opening} value={money(r.opening)} hint={r.opening === null ? missing(from, r.openingSnapshotDate) : `Snapshot of ${D(from)}`} />
          <StatTile tone="ok" label="Verified in the period" value={money(r.verifiedAllocations)} hint="On bills; the only collections" />
          <StatTile label="Closing outstanding" value={money(r.actualClosing)} hint={r.actualClosing === null ? missing(to, r.closingSnapshotDate) : `Snapshot of ${D(to)}`} />
          <StatTile label="Difference" value={money(r.discrepancy)} tone={r.discrepancy === null ? undefined : r.reconciles ? "ok" : "stop"}
            hint={r.discrepancy === null ? "Needs both opening and closing" : r.reconciles ? "Reconciles exactly" : "Does not reconcile — check before relying on it"} />
        </div>

        <div className="mt-6 grid grid-cols-[minmax(0,1fr)] items-start gap-5 min-[1100px]:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <div className="grid min-w-0 gap-5">
          {figures(groups[0])}
          <Card title="When it was measured (Dhaka time)">
            <Facts rows={[
              ["Opening snapshot", humanTime(r.openingCapturedAt)],
              ["Closing snapshot", humanTime(r.closingCapturedAt)],
            ]} />
            <Disclosure summary="How movements are counted" className="mt-1"><p>
              With both snapshots, movements are counted between these exact times; a payment after the closing one belongs to the next period. Otherwise they are the records dated after {D(from)}, up to and including {D(to)}. A missing snapshot stays unknown — never invented.
            </p></Disclosure>
          </Card>
          </div>
          <div className="grid min-w-0 gap-5">
          <Card title="What the closing is made of">
            <Facts rows={[
              ["Undisputed", money(r.closingBreakdown?.undisputed ?? null)],
              [<>Disputed<span className="block text-xs">Not chased · {r.openDisputes} open dispute{r.openDisputes === 1 ? "" : "s"} now</span></>, money(r.disputedOutstanding)],
              [<>Held<span className="block text-xs">Allocation or delivery review, retailer hold</span></>, money(r.heldOutstanding)],
              ["In review", money(r.closingBreakdown?.inReview ?? null)],
            ]} />
            <p className="mt-3 text-xs text-vault-muted">All of it is in the total — held money is shown, never hidden.</p>
          </Card>
          {figures(groups[1])}
          <p className="text-xs text-vault-muted">Promises, pending cash and write-offs are never counted as money received.</p>
          </div>
        </div>
      </Page>
    </>
  );
}
