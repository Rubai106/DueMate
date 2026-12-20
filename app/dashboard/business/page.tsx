import { dashboardSession } from "../tenant";
import { cardCls, Kicker, TopBar } from "../ui";
import { currentPlan, workspaceUsage, impactReport, promisePerformance } from "@/lib/intelligence-db";
import { entitlement, roi } from "@/lib/intelligence";
import { formatTaka } from "@/lib/format";
import { inputCls } from "@/lib/ui";
import { isOwner } from "@/lib/roles";
export const dynamic = "force-dynamic"; export const runtime = "nodejs";
// Business readiness: plan/entitlements, measured usage, ROI simulator
// (assumptions labelled), impact report. No invented price or savings.
export default async function BusinessPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams; const { distributorId, role } = await dashboardSession();
  if (!isOwner(role)) return (<><TopBar section="business" /><p className="m-7 rounded-md border border-hairline bg-vault-panel px-4 py-3 text-sm">Only the owner can open Plan & business.</p></>);
  const [plan, usage, impact, promises] = await Promise.all([currentPlan(distributorId), workspaceUsage(distributorId), impactReport(distributorId), promisePerformance(distributorId)]);
  const ent = plan ? entitlement({ ...plan, features: plan.features ?? {} }, { shops: usage.shops, invoices: usage.invoices, staff: usage.staff, ai: usage.ai }, plan.trial_ends_at) : null;
  // reductionPct: an explicit 0% assumption must stay 0 — only an
  // absent/blank (or non-numeric) value falls back to the 25 default.
  const reductionPct = sp.reduction !== undefined && sp.reduction !== "" && Number.isFinite(Number(sp.reduction)) ? Number(sp.reduction) : 25;
  // The values the simulator actually runs on — the inputs below show
  // these same numbers, so a result never sits under blank fields
  // (design audit item 10). Parsing/defaults unchanged.
  const simInputs = { staff: Number(sp.staff) || 2, hours: Number(sp.hours) || 40, rate: Number(sp.rate) || 200, reduction: reductionPct, price: sp.price ?? "", other: Number(sp.other) || 0 };
  const sim = roi({ staff: simInputs.staff, hoursPerMonth: simInputs.hours, costPerHour: simInputs.rate, reductionPct, subscription: sp.price ? Number(sp.price) : null, otherCost: simInputs.other });
  return (<><TopBar section="business" /><div className="px-5 pb-24 pt-6 min-[901px]:px-7">
    <section className={cardCls} aria-label="Plan and usage"><Kicker>Business readiness</Kicker>
      <h2 className="mt-2 text-[1.15rem] font-semibold">{plan ? `${plan.name} · ${ent?.priceLabel} · ${ent?.phase}` : "No plan yet"}</h2>
      <p className="text-sm text-vault-muted">{ent?.note ? `${ent.note} ` : ""}Role: {role}. Measured usage only — provider cost is unknown until a rate card is configured, never shown as zero.</p>
      <ul className="mt-3 text-sm">{ent?.rows.map(r => <li key={r.key}>{r.key}: {r.used} / {r.max ?? "unlimited"} ({r.state})</li>)}</ul>
      <p className="mt-2 text-sm">Imports {usage.imports} · AI requests {usage.aiRequests} · audio {usage.audioSeconds === null ? `unknown (${usage.audioUnknownEvents} transcription(s) without a provider duration${usage.audioSecondsKnown !== null ? `, ${Math.round(usage.audioSecondsKnown)}s known` : ""})` : `${Math.round(usage.audioSeconds)}s`}</p>
      <a className="text-sm font-semibold text-vault-gold" href="/api/export/workspace">Download complete workspace export (owner, integrity manifest)</a>
    </section>
    <section className={cardCls + " mt-6"} aria-label="ROI simulator"><Kicker>Break-even simulator — assumptions</Kicker>
      <form method="get" className="mt-3 grid gap-3 sm:grid-cols-3">
        {[["staff","Collection staff"],["hours","Follow-up hours / month"],["rate","Staff cost / hour (৳)"],["reduction","Assumed time reduction %"],["price","Proposed subscription (৳, optional)"],["other","Other monthly cost (৳)"]].map(([n,l]) =>
          <label key={n} className="text-sm">{l}<input name={n} type="number" min="0" defaultValue={simInputs[n as keyof typeof simInputs]} inputMode="numeric" className={inputCls + " mt-1"} /></label>)}
        <button className="rounded-lg bg-vault-gold px-6 py-2.5 text-sm font-bold text-white transition-colors hover:bg-vault-goldsoft" type="submit">Calculate</button>
      </form>
      {sim.invalidInputs.length > 0 && <p role="alert" className="mt-3 rounded-md border border-red-400/50 px-3 py-2 text-sm text-[#b3261e]">These inputs cannot be negative: {sim.invalidInputs.join(", ")}. They were calculated as 0 — enter 0 or more.</p>}
      {sim.reductionClamped && <p role="note" className="mt-3 rounded-md border border-[#e6c770] bg-[#fbf1d3] px-3 py-2 text-sm text-[#4a3500]">You entered a {reductionPct}% time reduction — calculated at {sim.effectiveReductionPct}% instead, because saved time cannot be {reductionPct > 100 ? "more than all the follow-up time there is" : "negative"}.</p>}
      <p className="mt-3 text-sm">Labour cost {formatTaka(sim.labour)} · potential saving {formatTaka(sim.potentialSaving)} · break-even subscription {formatTaka(sim.breakEvenSubscription)}{sim.netAtSubscription !== null ? ` · net ${formatTaka(sim.netAtSubscription)}` : ""}</p>
      <p className="text-xs text-vault-muted">{sim.label} Sensitivity: {sim.sensitivity.map(s => `${s.reductionPct}% → ${formatTaka(s.potentialSaving)}`).join(" · ")}</p>
    </section>
    <section className={cardCls + " mt-6"} aria-label="Impact report"><Kicker>Responsible impact — measured outcomes</Kicker>
      {impact?.demoExcluded
        ? <p className="mt-2 rounded-xl border border-vault-gold/30 p-3 text-sm">{impact.demoNote}</p>
        : <p className="mt-2 text-sm">Confirmed balances {impact?.confirmed_balances ?? 0} · verified received {formatTaka(Number(impact?.verified_received ?? 0))} · promises kept {promises.kept}/{promises.total} · follow-ups blocked by policy {impact?.blocked ?? 0} · contact withdrawals {impact?.withdrawals ?? 0} · human-help {impact?.human_help ?? 0}</p>}
      <p className="text-xs text-vault-muted">Outcomes, not causation. No percentage improvement is claimed without a valid comparison period; sample data is not operational performance. <a className="font-semibold text-vault-gold" href="/dashboard/impact">Full impact framework with definitions →</a></p>
    </section>
  </div></>);
}
