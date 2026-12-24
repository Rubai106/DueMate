import { Fragment } from "react";
import { TopBar } from "../ui";
import { Chip, Disclosure, Facts, moneyCls, Notice, Page, PageHeader, secondaryBtn, tableCls, tdCls, thCls } from "../kit";
import { Split, type Part } from "../charts";
import PickLink from "../PickLink";
import Waterfall, { type Step } from "./Waterfall";
import { dashboardSession } from "../tenant";
import { captureSnapshot, closeOutReport, listSnapshots } from "@/lib/intelligence-db";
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
  // One tap per usual period. Movements are counted after the opening date, so a
  // calendar month opens on the last day of the month before it.
  const monthOpen = addDaysISO(today.slice(0, 8) + "01", -1);
  const firstSaved = String((await listSnapshots(distributorId, 200)).at(-1)?.business_date ?? "").slice(0, 10);
  const choices: [string, string, string][] = [
    ["Last 7 days", addDaysISO(today, -7), today], ["Last 30 days", addDaysISO(today, -30), today],
    ["This month", monthOpen, today], ["Last month", addDaysISO(monthOpen.slice(0, 8) + "01", -1), monthOpen],
  ];
  if (isISODate(firstSaved) && firstSaved < today && !choices.some(([, a, b]) => a === firstSaved && b === today)) choices.push([`Since ${formatDateBD(firstSaved)}, first saved day`, firstSaved, today]);
  const period = (
    <section aria-label="Period" className="border-y border-hairline py-4">
      <nav aria-label="Quick periods" className="mb-3 flex flex-wrap gap-2">
        {choices.map(([name, a, b]) => {
          const on = a === from && b === to;
          return <PickLink key={name} href={`/dashboard/close-out?from=${a}&to=${b}`} aria-current={on ? "true" : undefined}
            className={`inline-flex min-h-11 items-center rounded-full border px-4 text-[0.95rem] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold ${on ? "border-vault-gold bg-accent-soft text-vault-gold" : "border-hairline bg-surface text-vault-muted hover:border-vault-gold hover:text-vault-ink"}`}>{name}</PickLink>;
        })}
      </nav>
      <form method="get">
        <DateRange key={`${from}_${to}`} from={sp.from ?? from} to={sp.to ?? to} today={today} idPrefix="close" strict
          fromLabel="Opening date" toLabel="Closing date">
          <button className={secondaryBtn} type="submit">{t.applyPeriod}</button>
        </DateRange>
      </form>
    </section>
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
    { title: "Movements in the period", note: "Opening + movements = expected closing", rows: [
      { label: t.opening, value: r.opening, note: r.opening === null ? missing(from, r.openingSnapshotDate) : undefined },
      { label: t.newInvoices, value: r.newInvoices, sign: "+" },
      { label: t.verifiedAllocations, value: r.verifiedAllocations, sign: "−", note: "The only collections in this report" },
      { label: t.approvedCredits, value: r.approvedCredits, sign: "−" },
      { label: t.reversals, value: r.reversals, sign: "+" },
      { label: t.writeOffs, value: r.writeOffs, sign: "−" },
      { label: "Status transitions (net)", value: r.statusTransitionNet, note: "Disputes and holds move money inside the total, not out of it" },
      { label: t.expectedClosing, value: r.expectedClosing, strong: true, note: r.expectedClosing === null ? "Needs a known opening" : undefined },
      { label: t.actualClosing, value: r.actualClosing, note: r.actualClosing === null ? missing(to, r.closingSnapshotDate) : undefined },
      { label: "Difference", value: r.discrepancy, note: r.discrepancy === null ? "Needs both opening and closing" : r.reconciles ? "Reconciles exactly" : "Does not reconcile — check before relying on it" },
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
  // The sum on screen. Only lines that moved; the rest are named underneath.
  const moves: Step[] = [
    { key: "new", label: "New bills", sign: "+", value: r.newInvoices, tone: "muted", about: "Bills added in the period.", link: { href: "/dashboard/retailers", text: "See the shops" } },
    { key: "received", label: "Money received", sign: "−", value: r.verifiedAllocations, tone: "ok", about: "Payments confirmed and put on bills. This is the only money collected here; promises and unchecked cash are not in it.", link: { href: "/dashboard/settlement", text: "See the payments" } },
    { key: "credits", label: "Credit notes", sign: "−", value: r.approvedCredits, tone: "muted", about: "Approved returns and corrections. They lower what is owed, but no money came in.", link: { href: "/dashboard/adjustments", text: "See the credit notes" } },
    { key: "reversed", label: "Payments taken back", sign: "+", value: r.reversals, tone: "stop", about: "A payment was reversed, so the shop owes that money again.", link: { href: "/dashboard/settlement", text: "See the payments" } },
    { key: "off", label: "Written off", sign: "−", value: r.writeOffs, tone: "muted", about: "Old debt that was given up. It is not money received." },
  ];
  const still = moves.filter((m) => m.value === 0);
  const steps: Step[] = [
    { key: "open", label: `Owed on ${D(from)}`, sign: "", value: r.opening, unknown: "Not saved", tone: "muted", about: r.opening === null ? `${missing(from, r.openingSnapshotDate)}. DueMate does not guess what was owed that day.` : `Saved ${humanTime(r.openingCapturedAt)}.` },
    ...moves.filter((m) => m.value !== 0),
    { key: "close", label: `Owed on ${D(to)}`, sign: "=", value: r.actualClosing, unknown: "Not saved", tone: "muted", about: r.actualClosing === null ? `${missing(to, r.closingSnapshotDate)}.${r.expectedClosing === null ? "" : ` By the lines above it should be ${formatTaka(r.expectedClosing)}.`}` : `Saved ${humanTime(r.closingCapturedAt)}.`, link: to === today ? { href: "/dashboard/ageing", text: "See the unpaid bills" } : undefined },
  ];
  const paused: Part[] = [
    { key: "disputed", label: `Disputed, ${r.openDisputes} open now`, value: r.disputedOutstanding ?? 0, tone: "stop" as const, href: "/dashboard/disputes" },
    { key: "held", label: "Held while something is checked", value: r.heldOutstanding ?? 0, tone: "stop" as const },
    { key: "review", label: "Old payment in review", value: r.closingBreakdown?.inReview ?? 0, tone: "warn" as const },
  ].filter((p) => p.value > 0);
  const waiting: [string, number | null, string][] = [
    ["Cash waiting for a check", r.pendingCash, "/dashboard/settlement#verify"], ["Credit notes waiting for approval", r.pendingCredits, "/dashboard/adjustments"], ["Confirmed cash not on a bill yet (today)", r.unallocated, "/dashboard/settlement"],
  ];
  const waits = waiting.filter(([, v]) => v !== 0);
  const download = (format: string) => `/api/close-out?from=${from}&to=${to}&format=${format}`;
  return (
    <>
      <TopBar section="close-out" hideTitle />
      <Page>
        <PageHeader title={t.closeOutTitle} sub="What was owed at the start, what moved, what is owed now" />
        <div className="mt-5">{period}</div>

        <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-2.5">
          <h2 className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[1.1rem] font-bold">{D(from)} to {D(to)}{r.reconciles && <Chip tone="ok">Adds up exactly</Chip>}</h2>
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
        {r.discrepancy !== null && !r.reconciles && <div className="mt-4"><Notice tone="stop"><b>Does not add up: {formatTaka(Math.abs(r.discrepancy))} {r.discrepancy > 0 ? "more" : "less"} than expected.</b> Check before relying on it.</Notice></div>}
        <Waterfall key={`${from}_${to}`} steps={steps} />
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-hairline pt-3 text-[0.92rem] text-vault-muted">
          <div className="space-y-1">{r.opening === null && <p>Nothing was saved on {D(from)}, so these lines cannot be added up.</p>}
          {still.length > 0 && <p><b className="font-semibold text-vault-ink">Nothing on:</b> {still.map((m) => m.label.toLowerCase()).join(", ")}.</p>}</div>
          {r.opening === null && firstSaved > from && firstSaved < to && <PickLink className="inline-flex min-h-11 items-center font-semibold text-vault-gold hover:text-vault-goldsoft" href={`/dashboard/close-out?from=${firstSaved}&to=${to}`}>Start from {D(firstSaved)}, the first saved day</PickLink>}
        </div>

        <div className="mt-10 grid grid-cols-[minmax(0,1fr)] items-start gap-x-14 gap-y-10 lg:grid-cols-2">
          <section aria-labelledby="made-h">
            <h2 id="made-h" className="border-b border-hairline pb-2.5 text-[1.1rem] font-bold">Can all of it be asked for?</h2>
            {r.closingBreakdown === null ? <p className="py-4 text-[0.95rem] text-vault-muted">Not saved on {D(to)}.</p>
              : r.actualClosing === 0 ? <p className="py-4 text-[0.95rem] text-vault-muted">Nothing was owed on {D(to)}.</p>
              : <div className="pt-4"><Split parts={[{ key: "yes", label: paused.length ? "Yes, no problem on it" : "Yes, all of it", value: r.closingBreakdown.undisputed, tone: "muted", href: to === today ? "/dashboard/ageing" : undefined }, ...paused]} />
                {paused.length > 0 && <p className="mt-2 text-sm text-vault-muted">Paused money is still owed, so it stays in the total.</p>}</div>}
          </section>
          <section aria-labelledby="wait-h">
            <h2 id="wait-h" className="border-b border-hairline pb-2.5 text-[1.1rem] font-bold">Waiting, not counted</h2>
            {waits.length === 0 ? <p className="py-4 text-[0.95rem] text-vault-muted">Nothing is waiting. No unchecked cash, no open credit notes.</p>
              : <ul className="divide-y divide-hairline">{waits.map(([name, v, href]) => (
                <li key={name}><a href={href} className="flex min-h-14 items-center gap-3 py-2 text-[0.95rem] hover:text-vault-gold"><span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${v === null ? "ring-1 ring-[#b7c3bd]" : "bg-[#e0a21b]"}`} /><span className="flex-1">{name}</span>
                  <span className={v === null ? "text-sm text-vault-muted" : "whitespace-nowrap font-mono font-semibold tabular-nums"}>{v === null ? `Not saved on ${D(to)}` : formatTaka(v)}</span><span aria-hidden="true" className="text-vault-gold">›</span></a></li>))}</ul>}
          </section>
        </div>

        <div className="mt-8 flex flex-wrap items-start gap-x-8 border-t border-hairline pt-3">
          <Disclosure summary="Every figure in a table" className="min-w-0 open:w-full">
            <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 text-vault-ink lg:grid-cols-2">{figures(groups[0])}{figures(groups[1])}</div>
          </Disclosure>
          <Disclosure summary="How movements are counted" className="max-w-3xl open:w-full">
            <Facts rows={[
              ["Opening snapshot (Dhaka time)", humanTime(r.openingCapturedAt)],
              ["Closing snapshot (Dhaka time)", humanTime(r.closingCapturedAt)],
            ]} />
            <p>
              With both snapshots, movements are counted between these exact times; a payment after the closing one belongs to the next period. Otherwise they are the records dated after {D(from)}, up to and including {D(to)}. A missing snapshot stays unknown — never invented. Promises, pending cash and write-offs are never counted as money received.
            </p>
          </Disclosure>
        </div>
      </Page>
    </>
  );
}
