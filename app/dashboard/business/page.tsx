import { dashboardSession } from "../tenant";
import { Card, Chip, Disclosure, Facts, Notice, Page, PageHeader, WithRail, moneyCls, primaryBtn, secondaryBtn, tableCls, tdCls, thCls } from "../kit";
import { TopBar } from "../ui";
import { currentPlan, workspaceUsage, impactReport, promisePerformance } from "@/lib/intelligence-db";
import { entitlement, roi } from "@/lib/intelligence";
import { effectivePlanSummaries } from "@/lib/plans";
import { formatTaka, formatCount } from "@/lib/format";
import { inputCls } from "@/lib/ui";
import { isOwner } from "@/lib/roles";
export const dynamic = "force-dynamic"; export const runtime = "nodejs";
// Business readiness: plan/entitlements, measured usage, ROI simulator
// (assumptions labelled), impact report. No invented price or savings.
export default async function BusinessPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams; const { distributorId, role } = await dashboardSession();
  if (!isOwner(role)) return (<><TopBar section="business" hideTitle /><Page><PageHeader title="Plan" /><div className="mt-5 max-w-2xl"><Notice tone="info">Only the owner can open Plan & business.</Notice></div></Page></>);
  const [plan, usage, impact, promises] = await Promise.all([currentPlan(distributorId), workspaceUsage(distributorId), impactReport(distributorId), promisePerformance(distributorId)]);
  // v0.28.0: currentPlan() has no row for a workspace nobody assigned a plan to.
  // The plan it is on by status is still named, as the platform console does.
  const summary = plan ? null : (await effectivePlanSummaries([distributorId])).get(distributorId) ?? null;
  const ent = plan ? entitlement({ ...plan, features: plan.features ?? {} }, { shops: usage.shops, invoices: usage.invoices, staff: usage.staff, ai: usage.ai }, plan.trial_ends_at) : null;
  // reductionPct: an explicit 0% assumption must stay 0 — only an
  // absent/blank (or non-numeric) value falls back to the 25 default.
  const reductionPct = sp.reduction !== undefined && sp.reduction !== "" && Number.isFinite(Number(sp.reduction)) ? Number(sp.reduction) : 25;
  // The values the simulator actually runs on — the inputs below show
  // these same numbers, so a result never sits under blank fields
  // (design audit item 10). Parsing/defaults unchanged.
  const simInputs = { staff: Number(sp.staff) || 2, hours: Number(sp.hours) || 40, rate: Number(sp.rate) || 200, reduction: reductionPct, price: sp.price ?? "", other: Number(sp.other) || 0 };
  const sim = roi({ staff: simInputs.staff, hoursPerMonth: simInputs.hours, costPerHour: simInputs.rate, reductionPct, subscription: sp.price ? Number(sp.price) : null, otherCost: simInputs.other });
  const rows = ent?.rows ?? (["shops", "invoices", "staff", "ai"] as const).map((key) => ({ key, used: usage[key], max: null, state: "" }));
  const sampleOnly = Boolean(impact?.demoExcluded);
  return (
    <>
      <TopBar section="business" hideTitle />
      <Page>
        <PageHeader title="Plan" sub={plan ? planLine(plan.name, ent?.priceLabel) : summary ? planLine(summary.name, summary.priceLabel) : "No plan yet"} />
        <WithRail className="mt-5" rail={<>
          <Card id="impact" title="Measured outcomes" footer={<a className="font-semibold text-vault-gold hover:text-vault-goldsoft" href="/dashboard/impact">Full impact framework with definitions →</a>}>
            {sampleOnly
              ? <p className="text-sm leading-relaxed">{impact?.demoNote}</p>
              : <Facts rows={[
                  ["Confirmed balances", impact?.confirmed_balances ?? 0], ["Verified received", formatTaka(Number(impact?.verified_received ?? 0))],
                  ["Promises kept", `${promises.kept} of ${promises.total}`], ["Follow-ups blocked by policy", impact?.blocked ?? 0],
                  ["Contact withdrawals", impact?.withdrawals ?? 0], ["Asked for a person", impact?.human_help ?? 0],
                ]} />}
            <p className="mt-3 text-xs leading-relaxed text-vault-muted">Outcomes, not causation. No percentage improvement is claimed without a valid comparison period; sample data is not operational performance.</p>
          </Card>
          <Card id="export" title="Your data">
            <p className="text-sm text-vault-muted">Every record in this workspace, with a manifest to check that nothing is missing.</p>
            <a className={secondaryBtn + " mt-3 w-full text-center"} href="/api/export/workspace">Download complete workspace export</a>
          </Card>
        </>}>
          <Card id="usage" title="Usage" chip={ent && <Chip tone={ent.phase === "active" ? "ok" : "warn"}>{ent.phase === "active" ? "Active" : ent.phase === "grace" ? "Grace period" : "Expired — records kept"}</Chip>}
            footer={<>{ent?.note ? `${ent.note} ` : ""}Provider cost is unknown until a rate card is configured, never shown as zero.</>}>
            <div className="-mx-4 -my-3">
              <table className={tableCls}>
                <thead><tr><th scope="col" className={thCls + " pl-4"}>Used by this workspace</th><th scope="col" className={thCls + " pr-4 !text-right"}>Now</th>{ent && <><th scope="col" className={thCls + " !text-right"}>Limit</th><th scope="col" className={thCls}><span className="sr-only">State</span></th></>}</tr></thead>
                <tbody>
                  {rows.map((x) => (
                    <tr key={x.key}>
                      <td className={tdCls + " pl-4"}>{USAGE_LABEL[x.key] ?? x.key}</td>
                      <td className={`${tdCls} ${moneyCls} pr-4 font-semibold`}>{formatCount(x.used)}</td>
                      {ent && <>
                        <td className={`${tdCls} ${moneyCls} text-vault-muted`}>{x.max === null ? "No limit" : formatCount(x.max)}</td>
                        <td className={tdCls + " w-[8.5rem] text-right"}>{x.state === "reached" ? <Chip tone="stop">Limit reached</Chip> : x.state === "warning" ? <Chip tone="warn">Near the limit</Chip> : null}</td>
                      </>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl className="-mx-4 mt-3 grid grid-cols-3 gap-4 border-t border-hairline px-4 pt-3 text-sm">
              {([["Imports", formatCount(usage.imports)], ["AI requests, all time", formatCount(usage.aiRequests)],
                ["AI audio", usage.audioSeconds !== null ? `${Math.round(usage.audioSeconds)}s` : usage.audioUnknownEvents > 0 ? "Unknown" : "None"]] as const).map(([k, v]) => (
                <div key={k}><dt className="text-xs text-vault-muted">{k}</dt><dd className="mt-0.5 font-semibold tabular-nums">{v}</dd></div>
              ))}
            </dl>
            {usage.audioUnknownEvents > 0 && <p className="mt-2 text-xs text-vault-muted">{usage.audioUnknownEvents} transcription{usage.audioUnknownEvents === 1 ? "" : "s"} came without a duration{usage.audioSecondsKnown !== null ? `; ${Math.round(usage.audioSecondsKnown)}s known` : ""}.</p>}
          </Card>

          <Card id="simulator" title="Break-even calculator" chip={<Chip tone="muted">Assumptions, not results</Chip>}>
            <div className="grid gap-x-8 gap-y-5 lg:grid-cols-[minmax(0,1fr)_17rem]">
              <form method="get" action="#simulator" className="grid content-start gap-4 sm:grid-cols-2">
                {[["staff","Collection staff"],["hours","Follow-up hours a month"],["rate","Staff cost an hour (৳)"],["reduction","Time you expect to save (%)"],["price","Subscription (৳, optional)"],["other","Other monthly cost (৳)"]].map(([n,l]) =>
                  <label key={n} className="text-sm font-medium">{l}<input name={n} type="number" min="0" defaultValue={simInputs[n as keyof typeof simInputs]} inputMode="numeric" className={inputCls + " mt-1.5 font-normal"} /></label>)}
                <div className="sm:col-span-2"><button className={primaryBtn} type="submit">Calculate</button></div>
              </form>
              <div aria-live="polite" className="self-start rounded-lg bg-paper px-4 py-3.5">
                <p className="text-sm text-vault-muted">Break-even subscription</p>
                <p className="mt-0.5 text-[1.6rem] font-semibold tabular-nums leading-tight">{formatTaka(sim.breakEvenSubscription)}<span className="text-sm font-normal text-vault-muted"> a month</span></p>
                <div className="mt-3 border-t border-hairline pt-3">
                  <Facts rows={[["Labour cost", formatTaka(sim.labour)], ["Possible saving", formatTaka(sim.potentialSaving)], ...(sim.netAtSubscription !== null ? [["Left after subscription", formatTaka(sim.netAtSubscription)] as [string, string]] : [])]} />
                </div>
              </div>
            </div>
            {sim.invalidInputs.length > 0 && <p role="alert" className="mt-4 rounded-lg border border-[#f0c1ba] bg-[#fdf1ef] px-3 py-2 text-sm text-[#7c1f15]">These inputs cannot be negative: {sim.invalidInputs.join(", ")}. They were calculated as 0 — enter 0 or more.</p>}
            {sim.reductionClamped && <p role="note" className="mt-4 rounded-lg border border-[#ecd894] bg-[#fdf6e2] px-3 py-2 text-sm text-[#5c4200]">You entered a {reductionPct}% time reduction — calculated at {sim.effectiveReductionPct}% instead, because saved time cannot be {reductionPct > 100 ? "more than all the follow-up time there is" : "negative"}.</p>}
            <p className="mt-4 text-xs leading-relaxed text-vault-muted">{sim.label}</p>
            <Disclosure summary="Saving at other percentages"><Facts rows={sim.sensitivity.map((x) => [`${x.reductionPct}% less time`, formatTaka(x.potentialSaving)])} /></Disclosure>
          </Card>
        </WithRail>
      </Page>
    </>
  );
}

const USAGE_LABEL: Record<string, string> = { shops: "Retailers", invoices: "Invoices", staff: "Team accounts", ai: "AI requests this month" };
// The unpriced plan is named "Approved (pricing not set)": do not say it twice.
const planLine = (name: string, price?: string) => `${name.replace(/ \(pricing not set\)$/, "")} · ${price === "Pricing not yet set" ? "no charge today" : price}`;
