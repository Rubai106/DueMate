import { TopBar } from "../ui";
import { Disclosure, Page, PageHeader, Section, primaryBtn, secondaryBtn } from "../kit";
import { DateRange } from "../../DateFields";
import { formatDateBD } from "@/lib/dates";
import { addDaysISO } from "@/lib/date-input";
import { dashboardSession } from "../tenant";
import { measuredImpact, IMPACT_METRICS, type ImpactMetricDefinition, type ImpactMetricValue } from "@/lib/impact";
import { formatTaka } from "@/lib/format";
import { dhakaToday } from "@/lib/api-helpers";
import { isRealCalendarDate } from "@/lib/importRows";
import { isOwner } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Impact: measured outcomes for this workspace under three questions. Each
// figure opens to its formula, source, exclusions and limits (lib/impact.ts).
// Sample data is never measured: the same page is drawn with empty marks.
// Outcomes, not causation; no trend without a comparison period.

type SP = Promise<Record<string, string | undefined>>;

const GROUPS: [id: string, title: string, measures: [key: string, name: string][]][] = [
  ["money", "Did the money arrive?", [["verified_received", "Money confirmed as received"], ["pending_cash_now", "Cash waiting for your check"], ["overdue_outstanding_now", "Late and still owed"], ["reversal_rate", "Payments taken back"]]],
  ["clear", "Were promises kept and records checked?", [["promise_kept_rate", "Promises kept"], ["balance_confirmation_rate", "New bills the shop agreed"], ["credit_note_approval_rate", "Credit notes approved"], ["field_visit_review_rate", "Field visits checked"]]],
  ["fair", "Were shops treated fairly?", [["dispute_resolved_share", "Problems settled"], ["dispute_resolution_time", "Usual time to settle one"], ["dispute_rate", "Problems per new bill"], ["contact_policy_block_rate", "Follow-ups your rules stopped"]]],
];
const definition = (key: string) => IMPACT_METRICS.find((d) => d.key === key)!;
const NOW = new Set(["pending_cash_now", "overdue_outstanding_now"]);

/** "1 of 6" as six marks with one filled, or a bar when there are too many to count by eye. */
function Marks({ done, of }: { done: number; of: number }) {
  if (of > 20) return <span aria-hidden="true" className="mt-2.5 block h-3 w-full max-w-64 overflow-hidden rounded-full bg-[#e1e8e4]"><span className="bar-x block h-full bg-accent" style={{ width: `${(done / of) * 100}%` }} /></span>;
  return <span aria-hidden="true" className="mt-2.5 flex flex-wrap gap-1.5">{Array.from({ length: of }, (_, k) => <span key={k} className={`h-3.5 w-3.5 rounded-full ${k < done ? "bg-accent" : "border-2 border-[#c3cfc9]"}`} />)}</span>;
}
const Empty = () => <span aria-hidden="true" className="mt-2.5 flex gap-1.5">{[0, 1, 2, 3, 4].map((k) => <span key={k} className="h-3.5 w-3.5 rounded-full border-2 border-dashed border-[#c3cfc9]" />)}</span>;

/** How one measure is counted, opened from its line. */
const How = ({ def }: { def: ImpactMetricDefinition }) => (
  <dl className="mb-4 grid gap-x-4 gap-y-1 rounded-xl bg-[#f3f7f5] p-4 text-sm leading-relaxed">
    {([["Formula", def.formula], ["Counted", def.numerator], ["Out of", def.denominator], ["Period", def.period], ["Source", def.source], ["Left out", def.exclusions], ["Limits", def.limitations]] as [string, string | null][])
      .filter(([, v]) => v).map(([k, v]) => <div key={k}><dt className="inline font-semibold">{k}: </dt><dd className="inline text-vault-muted [overflow-wrap:anywhere]">{v}</dd></div>)}
  </dl>
);
const Open = () => <span className="text-vault-gold"><span className="sr-only">How it is measured</span><span aria-hidden="true" className="inline-block transition-transform group-open:rotate-90">›</span></span>;
const line = "cursor-pointer list-none rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold [&::-webkit-details-marker]:hidden hover:text-vault-gold";

function Metric({ def, name, m }: { def: ImpactMetricDefinition; name: string; m: ImpactMetricValue }) {
  const known = m.value !== null, share = known && def.unit === "percent" && m.denominator !== null && m.numerator <= m.denominator;
  const value = def.unit === "percent" ? `${m.numerator} ${share ? "of" : "to"} ${m.denominator}` : def.unit === "taka" ? formatTaka(m.value!) : def.unit === "days" ? `${m.value} day${m.value === 1 ? "" : "s"}` : String(m.value);
  return (
    <details className="group border-b border-hairline sm:open:col-span-2">
      <summary className={`flex min-h-[7.5rem] items-start justify-between gap-3 py-4 ${line}`}>
        <span className="min-w-0 flex-1">
          <span className="block text-[0.95rem] font-medium">{name}{NOW.has(def.key) && <span className="font-normal text-vault-muted"> · today</span>}</span>
          {known ? <span className="mt-0.5 block text-[1.45rem] font-bold leading-tight tracking-[-0.03em] tabular-nums text-vault-ink">{value}{def.unit === "percent" && <span className="ml-2 text-sm font-normal tracking-normal text-vault-muted">{m.value}%</span>}</span>
            : <span className="mt-0.5 block text-[0.95rem] text-vault-muted">{def.unit === "days" && m.denominator ? "Unknown: no time was recorded" : "Nothing to measure yet"}</span>}
          {share ? <Marks done={m.numerator} of={m.denominator!} /> : !known && <Empty />}
        </span>
        <Open />
      </summary>
      {m.note && <p className="mb-2 text-sm text-vault-muted">{m.note}</p>}
      <How def={def} />
    </details>
  );
}

export default async function ImpactPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const { distributorId, role } = await dashboardSession();
  if (!isOwner(role)) return (<><TopBar section="impact" hideTitle /><Page><PageHeader title="Impact" sub="Only the owner can open Impact." /></Page></>);
  const today = dhakaToday();
  const to = isRealCalendarDate(sp.to ?? "") ? sp.to! : today;
  const from = isRealCalendarDate(sp.from ?? "") ? sp.from! : addDaysISO(to, -89);
  const dateError = from > to ? `The start date (${formatDateBD(from)}) is after the end date (${formatDateBD(to)}) — swap the dates to see results.` : null;
  const report = dateError ? null : await measuredImpact(distributorId, from, to);
  const sample = report?.demoExcluded === true, metrics = report?.metrics ?? null;
  const nothing = !!metrics && metrics.every((m) => !m.numerator && !m.denominator);
  const periods: [string, string][] = [["30 days", addDaysISO(today, -29)], ["90 days", addDaysISO(today, -89)], ["This year", today.slice(0, 4) + "-01-01"]];
  const custom = !(to === today && periods.some(([, f]) => f === from));
  const chip = "inline-flex min-h-11 items-center rounded-lg px-4 text-[0.92rem] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold ";
  return (
    <>
      <TopBar section="impact" hideTitle />
      <Page>
        <PageHeader title="Impact" sub="What the records actually show. Outcomes, not proof of causation." />
        {sample ? (
          <p role="note" className="mt-5 rounded-xl bg-[#f3f7f5] px-4 py-3.5 text-[0.95rem]"><b className="font-semibold">Sample data is not measured.</b> In your own workspace these are answered from your real records. Open a line to see how it is counted.</p>
        ) : nothing ? (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-xl bg-[#f3f7f5] px-4 py-4"><p className="text-[0.95rem]"><b className="font-semibold">Nothing yet for these dates.</b> The marks fill in as you add bills and confirm payments.</p><a href="/dashboard/add-records" className={primaryBtn}>Add shops and bills</a></div>
        ) : null}
        {!sample && <>
          <nav aria-label="Period" className="mt-5 flex w-fit max-w-full flex-wrap gap-1 rounded-xl bg-[#eef3f0] p-1">
            {periods.map(([label, f]) => { const on = !custom && f === from; return <a key={label} href={`/dashboard/impact?from=${f}&to=${today}`} aria-current={on ? "true" : undefined} className={chip + (on ? "bg-surface text-vault-gold shadow-sm" : "text-vault-muted hover:text-vault-ink")}>{label}</a>; })}
          </nav>
          <Disclosure key={`${from}_${to}`} open={custom} summary={custom ? `Other dates: ${formatDateBD(from)} to ${formatDateBD(to)}` : "Other dates"} className="mt-2">
            <form method="get" className="text-vault-ink">
              <DateRange key={`${from}_${to}`} from={from} to={to} today={today} idPrefix="impact" fromLabel="From" toLabel="To">
                <button className={secondaryBtn} type="submit">Measure</button>
              </DateRange>
            </form>
          </Disclosure>
          {dateError && <p role="alert" className="mt-3 rounded-lg border border-[#f0c1ba] bg-[#fdf1ef] px-3 py-2 text-sm text-[#7c1f15]">{dateError}</p>}
        </>}

        {sample ? (
          // Nothing is measured, so the three questions and what would answer them.
          <div className="mt-8 grid items-start gap-x-10 gap-y-8 lg:grid-cols-3">
            {GROUPS.map(([id, title, measures]) => (
              <section key={id} aria-labelledby={`${id}-h`}><Empty /><h2 id={`${id}-h`} className="mt-3 border-b border-hairline pb-3 text-[1.1rem] font-bold leading-snug lg:min-h-[4.2rem]">{title}</h2>
                {measures.map(([k, name]) => <details key={k} className="group border-b border-hairline"><summary className={`flex min-h-12 items-center justify-between gap-3 text-[0.95rem] ${line}`}>{name}<Open /></summary><How def={definition(k)} /></details>)}
              </section>))}
          </div>
        ) : metrics && GROUPS.map(([id, title, measures]) => (
          <Section key={id} id={id} title={title} tone={nothing ? "muted" : "ok"} className="mt-8">
            <div className="grid items-start gap-x-8 sm:grid-cols-2 lg:grid-cols-4">
              {measures.map(([k, name]) => <Metric key={k} def={definition(k)} name={name} m={metrics.find((x) => x.definition.key === k)!} />)}
            </div>
          </Section>
        ))}
        {!sample && !dateError && <p className="mt-6 max-w-3xl text-sm text-vault-muted">From your own records for {formatDateBD(from)} to {formatDateBD(to)}, both days included. Lines marked “today” show the state now. No improvement is claimed: that would need an earlier period to compare with.</p>}
      </Page>
    </>
  );
}
