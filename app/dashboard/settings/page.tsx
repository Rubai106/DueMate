import { getWorkspace, getPool, isSampleScopeWorkspace } from "@/lib/db";
import { onboardingProgress } from "@/lib/intelligence-db";
import { integrationStatus, STATE_LABEL, type IntegrationState } from "@/lib/integrations";
import { workspaceStatus, trialDaysLeft } from "@/lib/workspace";
import BusinessDetails from "./BusinessDetails";
import GroqTestButton from "./GroqTestButton";
import { TopBar } from "../ui";
import ContactRulesForm from "./ContactRulesForm";
import { workspaceContactWindow } from "@/lib/contact-status";
import { insideWindow, isAllDay, windowLabel } from "@/lib/contact-window";
import { Card, Chip, Page, PageHeader, SettingRow, WithRail, type Tone } from "../kit";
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

type Item = Awaited<ReturnType<typeof integrationStatus>>[number];
const CHIP_TONE: Record<IntegrationState, Tone> = {
  ok: "ok", active: "ok", sandbox: "warn", configured_untested: "warn", not_configured: "muted", disabled: "muted", error: "stop", auth_failed: "stop",
};

export default async function SettingsPage() {
  const { distributorId, role, me } = await dashboardSession();
  // Server settings are for whoever runs DueMate; a business owner cannot change them.
  const operator = me.isPlatformAdmin === true;
  if (role !== "admin") {
    return (<><TopBar section="settings" /><p className="m-7 rounded-md border border-hairline bg-vault-panel px-4 py-3 text-sm">Only the owner can change settings.</p></>);
  }
  const pool = getPool();
  const [ws, onboarding, items, contactWin, sample] = await Promise.all([
    getWorkspace(distributorId), onboardingProgress(distributorId),
    integrationStatus((sql, p) => pool.query(sql, p as unknown[]), process.env, distributorId),
    workspaceContactWindow(distributorId), isSampleScopeWorkspace(distributorId),
  ]);
  const status = workspaceStatus(ws);
  const by = (k: string) => items.find((i) => i.key === k);
  // bKash test mode only works on sample data, so for a real business it is not connected.
  const plain = (key: string): Item | undefined => {
    const i = by(key);
    if (!i) return i;
    if (key === "bkash" && !sample && i.state === "sandbox") return { ...i, state: "not_configured", detail: "Retailers pay you in cash or by bKash as they do today. Staff record it and you confirm it; bKash is totalled together with cash. Payment links inside DueMate need your own bKash merchant account.", fix: operator ? "Server: set the four BKASH_ values and BKASH_SANDBOX=false." : "To connect a merchant account, contact DueMate support." };
    if (key === "ai" && !operator && i.state === "not_configured") return { ...i, detail: "Off. Everything else in DueMate works without it.", fix: "To switch it on, contact DueMate support." };
    return i;
  };
  const ai = plain("ai"), bkash = plain("bkash");
  const system = items.filter((i) => !["ai", "bkash"].includes(i.key));
  const systemBad = system.filter((i) => i.required && i.state !== "ok").length;
  const inside = insideWindow(contactWin);
  const trialDays = trialDaysLeft(ws);
  const statusText = status === "trial" ? `Trial · ${trialDays} day${trialDays === 1 ? "" : "s"} left` : status === "suspended" ? "Suspended" : "Approved";
  const Row = ({ i }: { i: Item }) => (
    <li className="py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">{i.name.replace(/ — optional$/, "")}{i.required && <span className="ml-1 text-xs font-normal text-vault-muted">· required</span>}</span>
        <Chip tone={CHIP_TONE[i.state]}>{STATE_LABEL[i.state]}</Chip>
      </div>
      <p className="mt-0.5 min-w-0 text-xs text-vault-muted [overflow-wrap:anywhere]">{i.detail}{i.fix && <> {i.fix}</>}</p>
    </li>
  );
  // v0.28.0: the choices the owner makes are one panel of labelled rows; what
  // the system reports about itself sits in the side rail.
  return (
    <>
      <TopBar section="settings" hideTitle />
      <Page>
        <PageHeader title="Settings" sub={`${ws?.name ?? "Your business"} · ${statusText}`} />
        <WithRail className="mt-5" rail={<>
          <Card id="setup" title={`Setup · ${onboarding.doneCount} of ${onboarding.steps.length}`} chip={<Chip tone={onboarding.doneCount === onboarding.steps.length ? "ok" : "warn"}>{onboarding.doneCount === onboarding.steps.length ? "Done" : "In progress"}</Chip>}>
            <ol className="-my-1 divide-y divide-hairline text-sm">
              {onboarding.steps.map((s, i) => (
                <li key={s.key} className="flex items-center justify-between gap-3 py-2">
                  <span className="flex min-w-0 gap-2.5">
                    <span aria-hidden="true" className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-bold ${s.done ? "bg-accent-soft text-accent" : "bg-paper text-vault-muted ring-1 ring-inset ring-hairline"}`}>{s.done ? "✓" : i + 1}</span>
                    <span className="min-w-0">{s.label}<span className="sr-only">{s.done ? " — done" : " — not done"}</span><span className="block text-xs text-vault-muted">{s.done ? s.evidence : s.hint}</span></span>
                  </span>
                  {!s.done && <a className="inline-flex min-h-11 shrink-0 items-center text-sm font-semibold text-vault-gold hover:text-vault-goldsoft" href={s.href}>Do it →</a>}
                </li>
              ))}
            </ol>
            {onboarding.warnings.length > 0 && <ul className="mt-2 space-y-1 border-t border-hairline pt-2 text-xs text-[#6b4a00]">{onboarding.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
          </Card>

          {operator && <Card id="integrations" title="System" chip={<Chip tone={systemBad ? "stop" : "ok"}>{systemBad ? `${systemBad} need attention` : "Ready"}</Chip>}
            footer={<>Same check as <code className="font-mono">npm run doctor</code>. Values are never shown.</>}>
            <ul className="-my-1 divide-y divide-hairline">{system.map((i) => <Row key={i.key} i={i} />)}</ul>
          </Card>}
          <Card id="help" title="Need help?"><p className="text-sm">Step-by-step answers for you, your team and your retailers.</p><a className="mt-1 inline-flex min-h-11 items-center text-sm font-semibold text-vault-gold hover:text-vault-goldsoft" href="/help">Open help →</a></Card>
        </>}>
          <div className="divide-y divide-hairline rounded-xl border border-hairline bg-surface shadow-card">
            <SettingRow id="business" title="Business details" chip={<Chip tone={status === "suspended" ? "stop" : status === "trial" ? "warn" : "ok"}>{statusText}</Chip>}
              about={status === "trial" ? "Records are open during the trial; online payments and AI unlock after approval." : ws?.owner_mobile ? `Owner mobile ${ws.owner_mobile}${ws.owner_mobile_verified_at ? " (verified)" : ""}` : "Retailers see this name on their bills."}>
              <BusinessDetails name={ws?.name ?? ""} ownerName={ws?.owner_name ?? ""} />
            </SettingRow>

            <SettingRow id="contact-rules" title="Contact rules" chip={<Chip tone={inside ? "ok" : "info"}>{inside ? "Open now" : "Closed now"}</Chip>}
              about="When staff may call, visit or send bill links. A retailer can contact you at any time.">
              <p className="mb-3 text-sm">Contact hours: <b className="font-semibold tabular-nums">{windowLabel(contactWin)}</b>{isAllDay(contactWin) ? "" : " Bangladesh time"}{contactWin.source === "server" ? " (server default)" : contactWin.source === "default" ? " (default)" : ""}</p>
              <ContactRulesForm openHour={isAllDay(contactWin) ? null : Math.floor(contactWin.openMin / 60)} closeHour={isAllDay(contactWin) ? null : Math.ceil(contactWin.closeMin / 60)} />
            </SettingRow>

            {ai && (
              <SettingRow id="ai" title="AI assistance" chip={<Chip tone={CHIP_TONE[ai.state]}>{STATE_LABEL[ai.state]}</Chip>}
                about="Optional. Used only by Practice and speech input. AI never confirms agreements, verifies payments or changes balances.">
                <p className="text-sm [overflow-wrap:anywhere]">{ai.detail}</p>
                {ai.fix && <p className={`mt-1 text-sm ${ai.state === "auth_failed" ? "font-semibold text-[#8e2318]" : "text-vault-muted"}`}>{ai.fix}</p>}
                {ai.state !== "not_configured" && <GroqTestButton failed={ai.state === "error" || ai.state === "auth_failed"} />}
              </SettingRow>
            )}

            {bkash && (
              <SettingRow id="payments" title="Payments (bKash)" chip={<Chip tone={CHIP_TONE[bkash.state]}>{STATE_LABEL[bkash.state]}</Chip>}
                about="A bKash payment counts only after bKash confirms it. Cash counts only after the owner verifies it.">
                <p className="text-sm [overflow-wrap:anywhere]">{bkash.detail}</p>
                {bkash.fix && <p className="mt-1 text-sm text-vault-muted">{bkash.fix}</p>}
              </SettingRow>
            )}

            <SettingRow id="calls" title="Automatic calls" chip={<Chip tone="muted">Not connected</Chip>}
              about="Calls that DueMate places by itself.">
              <p className="text-sm">{sample ? "In this sample workspace, automatic calls ring a registered test phone, never a retailer." : "DueMate does not phone your retailers. Call retailer opens your own phone with the number ready, and you save what they said."}</p>
              <p className="mt-1 text-sm text-vault-muted">Automatic calls need a licensed phone provider, and each retailer must agree to them first.</p>
            </SettingRow>
          </div>
        </WithRail>
        <footer className="mt-6 text-xs text-vault-muted">DueMate v{pkg.version}</footer>
      </Page>
    </>
  );
}
