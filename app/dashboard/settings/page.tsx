import { getWorkspace, getPool } from "@/lib/db";
import { onboardingProgress } from "@/lib/intelligence-db";
import { integrationStatus, STATE_LABEL, type IntegrationState } from "@/lib/integrations";
import { workspaceStatus, trialDaysLeft } from "@/lib/workspace";
import BusinessDetails from "./BusinessDetails";
import GroqTestButton from "./GroqTestButton";
import { TopBar } from "../ui";
import { dashboardSession } from "../tenant";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// v0.25.0 — Settings · Setup & integrations: the business details, the four
// setup steps, and the honest state of every setting and integration
// (lib/integrations.ts — the same check as `npm run doctor`). Owner only.
const TONE: Record<IntegrationState, string> = {
  ok: "text-accent", active: "text-accent", sandbox: "text-[#7a5500]", configured_untested: "text-[#7a5500]",
  not_configured: "text-vault-muted", disabled: "text-vault-muted", error: "text-[#a1261b] font-semibold",
};

export default async function SettingsPage() {
  const { distributorId, role } = await dashboardSession();
  if (role !== "admin") {
    return (<><TopBar section="settings" /><p className="m-7 rounded-md border border-hairline bg-vault-panel px-4 py-3 text-sm">Only the owner can change settings.</p></>);
  }
  const pool = getPool();
  const [ws, onboarding, items] = await Promise.all([
    getWorkspace(distributorId), onboardingProgress(distributorId),
    integrationStatus((sql, p) => pool.query(sql, p as unknown[]), process.env, distributorId),
  ]);
  const status = workspaceStatus(ws);
  return (
    <>
      <TopBar section="settings" />
      <div className="mx-auto grid max-w-4xl grid-cols-[minmax(0,1fr)] gap-8 px-5 pb-24 pt-5 min-[901px]:px-7">
        <section aria-labelledby="biz">
          <h2 id="biz" className="text-base font-semibold">Business</h2>
          <p className="mb-3 text-sm text-vault-muted">
            Workspace status: {status === "trial" ? `trial (${trialDaysLeft(ws)} day(s) left) — records are open; online payments and AI assistance unlock after approval` : status === "suspended" ? "suspended — contact DueMate support" : "approved"}
            {ws?.owner_mobile ? ` · Owner mobile ${ws.owner_mobile}${ws.owner_mobile_verified_at ? " (verified)" : ""}` : ""}
          </p>
          <BusinessDetails name={ws?.name ?? ""} ownerName={ws?.owner_name ?? ""} />
        </section>

        <section aria-labelledby="setup">
          <h2 id="setup" className="text-base font-semibold">Setup · {onboarding.doneCount} of {onboarding.steps.length} done</h2>
          <ol className="mt-2 divide-y divide-hairline rounded-md border border-hairline bg-vault-panel text-sm">
            {onboarding.steps.map((s, i) => (
              <li key={s.key} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                <span><b className={s.done ? "text-accent" : ""}>{s.done ? "✓" : i + 1}</b> {s.label}<span className="block text-xs text-vault-muted">{s.done ? s.evidence : s.hint}</span></span>
                {!s.done && <a className="text-sm font-semibold text-vault-gold hover:text-vault-goldsoft" href={s.href}>Do it →</a>}
              </li>
            ))}
          </ol>
          {onboarding.warnings.length > 0 && <ul className="mt-2 list-disc pl-5 text-sm text-[#7a5500]">{onboarding.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
        </section>

        <section aria-labelledby="integrations">
          <h2 id="integrations" className="text-base font-semibold">Configuration and integrations</h2>
          <p className="text-sm text-vault-muted">Retailers, invoices, follow-up and payment verification need only the required items. Nothing optional is needed for daily work. The server administrator can run <code className="font-mono">npm run doctor</code> for the same check.</p>
          <div className="mt-2 overflow-x-auto rounded-md border border-hairline bg-vault-panel">
            <table className="w-full text-sm">
              <thead className="border-b border-hairline text-left text-xs text-vault-muted"><tr><th className="px-3 py-2 font-medium">Item</th><th className="px-3 py-2 font-medium">State</th><th className="px-3 py-2 font-medium">Details</th></tr></thead>
              <tbody>{items.map((i) => (
                <tr key={i.key} className="border-b border-hairline align-top last:border-b-0">
                  <td className="px-3 py-2">{i.name}{i.required && <span className="block text-xs text-vault-muted">Required</span>}</td>
                  <td className={`px-2 py-2 sm:px-3 ${TONE[i.state]}`}>{STATE_LABEL[i.state]}</td>
                  <td className="px-2 py-2 [overflow-wrap:anywhere] sm:px-3">{i.detail}{i.fix && <span className="block text-xs text-vault-muted">{i.fix}</span>}
                    {i.key === "ai" && i.state !== "not_configured" && <GroqTestButton failed={i.state === "error"} />}</td>
                </tr>))}</tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  );
}
