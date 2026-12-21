import { getWorkspace, getPool } from "@/lib/db";
import { onboardingProgress } from "@/lib/intelligence-db";
import { integrationStatus, STATE_LABEL, type IntegrationState } from "@/lib/integrations";
import { workspaceStatus, trialDaysLeft } from "@/lib/workspace";
import BusinessDetails from "./BusinessDetails";
import GroqTestButton from "./GroqTestButton";
import { TopBar } from "../ui";
import ContactRulesForm from "./ContactRulesForm";
import { workspaceContactWindow } from "@/lib/contact-status";
import { insideWindow, windowLabel } from "@/lib/contact-window";
import { Card, Chip, PageHeader, type Tone } from "../kit";
import { dashboardSession } from "../tenant";
import pkg from "../../../package.json";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// v0.26.0 — grouped cards: business details, contact rules (editable
// contact hours), AI assistance (status from lib/integrations.ts
// aiAssistanceStatus — the same source Practice reads — and the test
// button), payments, setup and system checks.
// v0.25.0 — Settings · Setup & integrations: the business details, the four
// setup steps, and the honest state of every setting and integration
// (lib/integrations.ts — the same check as `npm run doctor`). Owner only.

const CHIP_TONE: Record<IntegrationState, Tone> = {
  ok: "ok", active: "ok", sandbox: "warn", configured_untested: "warn", not_configured: "muted", disabled: "muted", error: "stop", auth_failed: "stop",
};

export default async function SettingsPage() {
  const { distributorId, role } = await dashboardSession();
  if (role !== "admin") {
    return (<><TopBar section="settings" /><p className="m-7 rounded-md border border-hairline bg-vault-panel px-4 py-3 text-sm">Only the owner can change settings.</p></>);
  }
  const pool = getPool();
  const [ws, onboarding, items, contactWin] = await Promise.all([
    getWorkspace(distributorId), onboardingProgress(distributorId),
    integrationStatus((sql, p) => pool.query(sql, p as unknown[]), process.env, distributorId),
    workspaceContactWindow(distributorId),
  ]);
  const status = workspaceStatus(ws);
  const by = (k: string) => items.find((i) => i.key === k);
  const ai = by("ai"), bkash = by("bkash");
  const system = items.filter((i) => !["ai", "bkash"].includes(i.key));
  const systemBad = system.filter((i) => i.required && i.state !== "ok").length;
  const inside = insideWindow(contactWin);
  const trialDays = trialDaysLeft(ws);
  const statusText = status === "trial" ? `Trial · ${trialDays} day${trialDays === 1 ? "" : "s"} left` : status === "suspended" ? "Suspended" : "Approved";
  const Row = ({ i }: { i: NonNullable<ReturnType<typeof by>> }) => (
    <li className="py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">{i.name.replace(/ — optional$/, "")}{i.required && <span className="ml-1 text-xs font-normal text-vault-muted">· required</span>}</span>
        <Chip tone={CHIP_TONE[i.state]}>{STATE_LABEL[i.state]}</Chip>
      </div>
      <p className="mt-0.5 min-w-0 text-xs text-vault-muted [overflow-wrap:anywhere]">{i.detail}{i.fix && <> {i.fix}</>}</p>
    </li>
  );
  return (
    <>
      <TopBar section="settings" hideTitle />
      <div className="mx-auto max-w-5xl px-5 pb-24 pt-5 min-[901px]:px-7">
        <PageHeader title="Settings" sub={`${ws?.name ?? "Your business"} · ${statusText}`} />
        <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-2">
          <Card id="business" title="Business details" chip={<Chip tone={status === "suspended" ? "stop" : status === "trial" ? "warn" : "ok"}>{statusText}</Chip>}
            footer={status === "trial" ? "Records are open during the trial; online payments and AI unlock after approval." : ws?.owner_mobile ? `Owner mobile ${ws.owner_mobile}${ws.owner_mobile_verified_at ? " (verified)" : ""}` : undefined}>
            <BusinessDetails name={ws?.name ?? ""} ownerName={ws?.owner_name ?? ""} />
          </Card>

          <Card id="contact-rules" title="Contact rules" chip={<Chip tone={inside ? "ok" : "info"}>{inside ? "Open now" : "Closed now"}</Chip>}
            footer="Applies to calls, visits and bill links started by staff. A conversation the retailer starts can always be recorded.">
            <p className="mb-3 text-sm">Contact hours: <b className="font-mono">{windowLabel(contactWin)}</b> Bangladesh time{contactWin.source === "server" ? " (server default)" : contactWin.source === "default" ? " (default)" : ""}.</p>
            <ContactRulesForm openHour={Math.floor(contactWin.openMin / 60)} closeHour={Math.ceil(contactWin.closeMin / 60)} />
          </Card>

          {ai && (
            <Card id="ai" title="AI assistance (Groq)" chip={<Chip tone={CHIP_TONE[ai.state]}>{STATE_LABEL[ai.state]}</Chip>}
              footer="Optional. Used only by Practice and speech input. AI never confirms agreements, verifies payments or changes balances.">
              <p className="text-sm [overflow-wrap:anywhere]">{ai.detail}</p>
              {ai.fix && <p className={`mt-1 text-sm ${ai.state === "auth_failed" ? "font-semibold text-[#8e2318]" : "text-vault-muted"}`}>{ai.fix}</p>}
              {ai.state !== "not_configured" && <GroqTestButton failed={ai.state === "error" || ai.state === "auth_failed"} />}
            </Card>
          )}

          {bkash && (
            <Card id="payments" title="Payments (bKash)" chip={<Chip tone={CHIP_TONE[bkash.state]}>{STATE_LABEL[bkash.state]}</Chip>}
              footer="A bKash payment counts only after bKash confirms it. Cash counts only after the owner verifies it.">
              <p className="text-sm [overflow-wrap:anywhere]">{bkash.detail}</p>
              {bkash.fix && <p className="mt-1 text-xs text-vault-muted">{bkash.fix}</p>}
            </Card>
          )}

          <Card id="setup" title={`Setup · ${onboarding.doneCount} of ${onboarding.steps.length}`} chip={<Chip tone={onboarding.doneCount === onboarding.steps.length ? "ok" : "warn"}>{onboarding.doneCount === onboarding.steps.length ? "Done" : "In progress"}</Chip>}>
            <ol className="-my-1 divide-y divide-hairline text-sm">
              {onboarding.steps.map((s, i) => (
                <li key={s.key} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="min-w-0"><b className={s.done ? "text-accent" : ""}>{s.done ? "✓" : i + 1}</b> {s.label}<span className="block text-xs text-vault-muted">{s.done ? s.evidence : s.hint}</span></span>
                  {!s.done && <a className="inline-flex min-h-11 items-center text-sm font-semibold text-vault-gold hover:text-vault-goldsoft" href={s.href}>Do it →</a>}
                </li>
              ))}
            </ol>
            {onboarding.warnings.length > 0 && <ul className="mt-2 list-disc pl-5 text-sm text-[#7a5500]">{onboarding.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
          </Card>

          <Card id="integrations" title="System" chip={<Chip tone={systemBad ? "stop" : "ok"}>{systemBad ? `${systemBad} need attention` : "Ready"}</Chip>}
            footer={<>The server administrator can run <code className="font-mono">npm run doctor</code> for the same check. Values are never shown.</>}>
            <ul className="-my-1 divide-y divide-hairline">{system.map((i) => <Row key={i.key} i={i} />)}</ul>
          </Card>
        </div>
        <footer className="mt-6 text-center text-xs text-vault-muted">DueMate v{pkg.version}</footer>
      </div>
    </>
  );
}
