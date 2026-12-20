import { cardCls, Kicker, TopBar } from "../ui";
import { dashboardSession } from "../tenant";
import { measuredImpact, IMPACT_METRICS } from "@/lib/impact";
import { formatTaka } from "@/lib/format";
import { inputCls, ghostBtn } from "@/lib/ui";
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

function daysAgoISO(today: string, days: number): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export default async function ImpactPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const { distributorId, role } = await dashboardSession();
  if (!isOwner(role)) return (<><TopBar section="impact" /><p className="m-7 rounded-md border border-hairline bg-vault-panel px-4 py-3 text-sm">Only the owner can open Impact.</p></>);
  const today = dhakaToday();
  const to = isRealCalendarDate(sp.to ?? "") ? sp.to! : today;
  const from = isRealCalendarDate(sp.from ?? "") ? sp.from! : daysAgoISO(to, 89);
  const dateError = from > to ? `From (${from}) is after To (${to}) — swap the dates to see results.` : null;
  const report = dateError ? null : await measuredImpact(distributorId, from, to);

  return (
    <>
      <TopBar section="impact" />
      <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
        <section className={cardCls} aria-label="Impact period">
          <Kicker>Impact framework · measured outcomes</Kicker>
          <h2 className="mt-2 font-vault text-[1.15rem] font-semibold">
            What the records actually show
          </h2>
          <p className="mt-1 max-w-3xl text-sm text-vault-muted">
            Every figure below is computed from this workspace&apos;s own records for
            the chosen period (Dhaka dates, inclusive), with its definition attached.
            Sample and synthetic data are excluded. These are outcomes, not proof of
            causation, and no improvement percentage is claimed without a valid
            comparison period.
          </p>
          <form className="mt-4 flex flex-wrap items-end gap-3" method="get">
            <label className="text-sm">
              From (yyyy-mm-dd)
              <input name="from" defaultValue={from} className={inputCls + " mt-1"} />
            </label>
            <label className="text-sm">
              To (yyyy-mm-dd)
              <input name="to" defaultValue={to} className={inputCls + " mt-1"} />
            </label>
            <button className={ghostBtn} type="submit">Measure</button>
            <a className="text-sm font-semibold text-vault-gold hover:text-vault-goldsoft" href="/dashboard/evidence">
              Invoice evidence timeline →
            </a>
          </form>
          {dateError && <p role="alert" className="mt-3 rounded-lg border border-red-400/50 px-3 py-2 text-sm text-[#b3261e]">{dateError}</p>}
          {report?.demoExcluded && (
            <p className="mt-3 rounded-xl border border-hairline p-3 text-sm">
              {report.demoNote}
            </p>
          )}
        </section>

        <section className={cardCls + " mt-6 overflow-x-auto"} aria-label="Impact metrics">
          <table className="w-full min-w-[860px] text-sm">
            <caption className="sr-only">Measured impact metrics with definitions</caption>
            <thead className="text-left text-xs text-vault-muted">
              <tr>
                <th className="py-2">Metric</th>
                <th>Measured value</th>
                <th>Numerator / denominator</th>
                <th>Definition</th>
              </tr>
            </thead>
            <tbody>
              {(report?.definitions ?? IMPACT_METRICS).map((def) => {
                const m = report?.metrics?.find((x) => x.definition.key === def.key);
                const value = !m
                  ? (dateError ? "Not measured (dates reversed)" : "Excluded (sample data)")
                  : m.value === null
                    ? def.unit === "days"
                      ? "Unknown (no recorded resolution time)"
                      : "Not measured (no denominator records)"
                    : def.unit === "percent"
                      ? `${m.value}%`
                      : def.unit === "taka"
                        ? formatTaka(m.value)
                        : def.unit === "days"
                          ? `${m.value} day(s)`
                          : String(m.value);
                return (
                  <tr key={def.key} className="border-t border-hairline align-top">
                    <th scope="row" className="py-3 pr-3 text-left font-semibold">{def.label}</th>
                    <td className="py-3 pr-3">
                      <span className="font-mono font-semibold">{value}</span>
                      {m?.note && <span className="block text-xs text-vault-muted">{m.note}</span>}
                    </td>
                    <td className="py-3 pr-3 font-mono text-xs">
                      {m
                        ? m.denominator === null
                          ? `${def.unit === "taka" ? formatTaka(m.numerator) : m.numerator} (total)`
                          : `${m.numerator} / ${m.denominator}`
                        : "—"}
                    </td>
                    <td className="max-w-md py-3 text-xs text-vault-muted"><details><summary className="cursor-pointer text-sm font-semibold text-accent">How it is measured</summary><div className="mt-2 space-y-1">
                      <span className="block"><strong className="text-vault-ink">Formula:</strong> {def.formula}</span>
                      <span className="block"><strong className="text-vault-ink">Numerator:</strong> {def.numerator}</span>
                      {def.denominator && (
                        <span className="block"><strong className="text-vault-ink">Denominator:</strong> {def.denominator}</span>
                      )}
                      <span className="block"><strong className="text-vault-ink">Period:</strong> {def.period}</span>
                      <span className="block"><strong className="text-vault-ink">Source:</strong> {def.source}</span>
                      <span className="block"><strong className="text-vault-ink">Exclusions:</strong> {def.exclusions}</span>
                      <span className="block"><strong className="text-vault-ink">Limitations:</strong> {def.limitations}</span></div></details></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-vault-muted">
            Period measured: {report?.from ?? from} to {report?.to ?? to} (Asia/Dhaka). Current-state
            metrics are labelled “as of today” in their definition.
          </p>
        </section>
      </div>
    </>
  );
}
