import { TopBar } from "../ui";
import { Card, Disclosure, Notice, Page, PageHeader, secondaryBtn, tableCls, thCls, tdCls } from "../kit";
import { DateRange } from "../../DateFields";
import { formatDateBD } from "@/lib/dates";
import { addDaysISO } from "@/lib/date-input";
import { dashboardSession } from "../tenant";
import { measuredImpact, IMPACT_METRICS } from "@/lib/impact";
import { formatTaka } from "@/lib/format";
import { dhakaToday } from "@/lib/api-helpers";
import { isRealCalendarDate } from "@/lib/importRows";
import { isOwner } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Impact framework: measured outcomes for this workspace, each with
// its formula, numerator, denominator, period, source, exclusions and
// limitations (lib/impact.ts). Demo/synthetic data is excluded — on a
// demo dataset only the definitions render. Outcomes, not causation:
// no improvement percentage is claimed without a comparison period.

type SP = Promise<Record<string, string | undefined>>;

export default async function ImpactPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const { distributorId, role } = await dashboardSession();
  if (!isOwner(role)) return (<><TopBar section="impact" hideTitle /><Page><PageHeader title="Impact" sub="Only the owner can open Impact." /></Page></>);
  const today = dhakaToday();
  const to = isRealCalendarDate(sp.to ?? "") ? sp.to! : today;
  const from = isRealCalendarDate(sp.from ?? "") ? sp.from! : addDaysISO(to, -89);
  const dateError = from > to ? `The start date (${formatDateBD(from)}) is after the end date (${formatDateBD(to)}) — swap the dates to see results.` : null;
  const report = dateError ? null : await measuredImpact(distributorId, from, to);

  const definitions = report?.definitions ?? IMPACT_METRICS;
  const how = (def: (typeof IMPACT_METRICS)[number]) => (
    <dl className="grid gap-x-4 gap-y-1 text-xs leading-relaxed sm:grid-cols-[6.5rem_minmax(0,1fr)]">
      {([["Formula", def.formula], ["Numerator", def.numerator], ["Denominator", def.denominator], ["Period", def.period], ["Source", def.source], ["Exclusions", def.exclusions], ["Limitations", def.limitations]] as [string, string | null][])
        .filter(([, v]) => v).map(([k, v]) => <div key={k} className="contents"><dt className="font-semibold text-vault-ink">{k}</dt><dd className="mb-1 text-vault-muted sm:mb-0">{v}</dd></div>)}
    </dl>
  );
  return (
    <>
      <TopBar section="impact" hideTitle />
      <Page>
        <PageHeader title="Impact" sub="What the records actually show. Outcomes, not proof of causation." />
        <div className="mt-5 grid gap-5">
          <Card>
            <form method="get">
              <DateRange key={`${from}_${to}`} from={from} to={to} today={today} idPrefix="impact" fromLabel="From" toLabel="To">
                <button className={secondaryBtn} type="submit">Measure</button>
              </DateRange>
            </form>
            {dateError && <p role="alert" className="mt-3 rounded-lg border border-[#f0c1ba] bg-[#fdf1ef] px-3 py-2 text-sm text-[#7c1f15]">{dateError}</p>}
            <Disclosure summary="How to read these figures" className="mt-2">
              <p className="max-w-3xl">Computed from this workspace&apos;s own records for the chosen period (Dhaka dates, both days included). Sample and synthetic data are excluded. No improvement percentage is claimed without a valid comparison period. Figures marked “as of today” in their definition are current, not for the period.</p>
            </Disclosure>
          </Card>

          {report?.demoExcluded && <Notice tone="info">{report.demoNote}</Notice>}

          {report?.metrics ? (
            <section aria-label="Impact metrics" className="min-w-0 rounded-xl border border-hairline bg-surface shadow-card">
              <table className={tableCls}>
                <caption className="px-4 py-3 text-left text-[0.95rem] font-semibold">{formatDateBD(report.from)} to {formatDateBD(report.to)}</caption>
                <thead><tr>
                  <th scope="col" className={`${thCls} w-1/3 !px-4`}>Result</th>
                  <th scope="col" className={`${thCls} !text-right`}>Measured</th>
                  <th scope="col" className={`${thCls} hidden !text-right sm:table-cell`}>Based on</th>
                  <th scope="col" className={`${thCls} hidden w-2/5 md:table-cell`}>Definition</th>
                </tr></thead>
                <tbody>
                  {definitions.map((def) => {
                    const m = report.metrics!.find((x) => x.definition.key === def.key);
                    const value = !m || m.value === null
                      ? def.unit === "days" ? "Unknown (no recorded resolution time)" : "Not measured (no denominator records)"
                      : def.unit === "percent" ? `${m.value}%` : def.unit === "taka" ? formatTaka(m.value) : def.unit === "days" ? `${m.value} day${m.value === 1 ? "" : "s"}` : String(m.value);
                    const known = m && m.value !== null;
                    return (
                      <tr key={def.key}>
                        <th scope="row" className={`${tdCls} !px-4 text-left font-medium`}>{def.label}
                          <details className="mt-0.5 font-normal md:hidden"><summary className="min-h-9 cursor-pointer py-1.5 text-xs font-semibold text-vault-gold">How it is measured</summary>{how(def)}</details>
                        </th>
                        <td className={`${tdCls} text-right`}>
                          <span className={known ? "font-mono text-base font-semibold tabular-nums" : "text-xs text-vault-muted"}>{value}</span>
                          {m?.note && <span className="block text-xs text-vault-muted">{m.note}</span>}
                        </td>
                        <td className={`${tdCls} hidden text-right tabular-nums text-vault-muted sm:table-cell`}>
                          {!m ? "—" : m.denominator === null ? "Total" : `${m.numerator} of ${m.denominator}`}
                        </td>
                        <td className={`${tdCls} hidden md:table-cell`}>
                          <details><summary className="cursor-pointer text-sm font-semibold text-vault-gold">How it is measured</summary><div className="mt-2">{how(def)}</div></details>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          ) : !dateError && (
            // Sample data: there is nothing to put in a value column, so the
            // reason is said once above and only the definitions are listed.
            <Card title={`What will be measured (${definitions.length})`}>
              <div className="grid gap-x-8 md:grid-cols-2 2xl:grid-cols-3">
                {definitions.map((def) => (
                  <details key={def.key} className="group border-b border-hairline">
                    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
                      {def.label}<span aria-hidden="true" className="text-vault-gold transition-transform group-open:rotate-90">›</span>
                    </summary>
                    <div className="pb-3">{how(def)}</div>
                  </details>
                ))}
              </div>
            </Card>
          )}
        </div>
      </Page>
    </>
  );
}
