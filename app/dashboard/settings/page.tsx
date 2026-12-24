import { getWorkspace, getPool, isSampleScopeWorkspace, getPermissionRecords } from "@/lib/db";
import { onboardingProgress } from "@/lib/intelligence-db";
import { integrationStatus, STATE_LABEL, type IntegrationState } from "@/lib/integrations";
import { workspaceStatus, trialDaysLeft } from "@/lib/workspace";
import BusinessDetails from "./BusinessDetails";
import GroqTestButton from "./GroqTestButton";
import { TopBar } from "../ui";
import ContactRulesForm from "./ContactRulesForm";
import HoursBar from "./HoursBar";
import { contactStatusForShops, workspaceContactWindow } from "@/lib/contact-status";
import { contactMinutes, insideWindow, isAllDay, windowLabel } from "@/lib/contact-window";
import { practiceConsentGate } from "@/lib/consent";
import { Card, Chip, Icon, Page, PageHeader, Section, SettingRow, type Tone } from "../kit";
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
  const [ws, onboarding, items, contactWin, sample, perms, shopIds] = await Promise.all([
    getWorkspace(distributorId), onboardingProgress(distributorId),
    integrationStatus((sql, p) => pool.query(sql, p as unknown[]), process.env, distributorId),
    workspaceContactWindow(distributorId), isSampleScopeWorkspace(distributorId),
    getPermissionRecords(distributorId),
    pool.query<{ id: number }>("SELECT id FROM shops WHERE distributor_id = $1", [distributorId]).then((r) => r.rows.map((x) => Number(x.id))),
  ]);
  // Every shop is in one of three groups: asked not to be contacted (the same
  // rule as the Retailers list), agreed to calls (the same rule as the call
  // gate), or no answer on record yet.
  const contact = await contactStatusForShops(distributorId, shopIds);
  const saidNo = shopIds.filter((id) => contact.get(id)?.optedOut).length;
  const agreed = shopIds.filter((id) => !contact.get(id)?.optedOut && practiceConsentGate(perms.get(id), { demoWorkspace: sample }).allowed).length;
  const permission: [string, number, string, string][] = [["Agreed to calls", agreed, "bg-[#0b7a54]", "/dashboard/retailers?show=all"], ["Not asked yet", shopIds.length - agreed - saidNo, "bg-[#e0a21b]", "/dashboard/retailers?show=all"], ["Asked not to be contacted", saidNo, "bg-[#d9604f]", "/dashboard/retailers?show=nocontact"]];
  const now = contactMinutes(new Date());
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
  // Working alone is a choice, so the optional step never keeps setup open.
  const left = onboarding.steps.filter((s) => !s.done), setupLeft = left.filter((s) => s.key !== "team").length;
  const say = "text-[0.95rem] leading-relaxed text-vault-muted [overflow-wrap:anywhere]";
  // A short list of answers: what each setting is now, and "Edit". Forms and
  // explanations open under their own row.
  return (
    <>
      <TopBar section="settings" hideTitle />
      <Page>
        <PageHeader title="Settings" />
        {setupLeft > 0 && <Card id="setup" className="mt-5 overflow-hidden !border-[#f0dfae] [&>header]:!border-[#f0dfae] [&>header]:bg-[#fff8e4]" title={`Finish setting up · ${onboarding.doneCount} of ${onboarding.steps.length} done`}>
          <ol className="grid gap-x-8 sm:grid-cols-2 xl:grid-cols-4">
            {onboarding.steps.map((s, i) => (
              <li key={s.key} className="flex min-h-14 items-center gap-3">
                <span aria-hidden="true" className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold ${s.done ? "bg-accent text-white" : "bg-[#fbeec2] text-[#6b4a00]"}`}>{s.done ? "✓" : i + 1}</span>
                {s.done ? <span className="text-[0.92rem] text-vault-muted">{s.label}<span className="sr-only"> — done</span></span>
                  : <a title={s.hint} className="inline-flex min-h-11 items-center text-[0.92rem] font-semibold text-vault-gold hover:text-vault-goldsoft" href={s.href}>{s.label} →<span className="sr-only"> — not done</span></a>}
              </li>
            ))}
          </ol>
        </Card>}
        {setupLeft === 0 && left.length > 0 && <p className="mt-3 text-[0.95rem] text-vault-muted">Working with others? <a href="/dashboard/team" className="inline-flex min-h-11 items-center font-semibold text-vault-gold hover:text-vault-goldsoft">Add your team →</a></p>}
        {/* Permission has its own row below, so its reminder is not said twice. */}
        {onboarding.warnings.filter((w) => !/call-permission|sample dataset|on trial/.test(w) && (operator || !w.startsWith("RETAILER_LINK_SECRET"))).map((w) => <p key={w} className="mt-2 text-sm text-[#6b4a00]">{w}</p>)}

        <Section id="your-business" title="Your business" className="mt-6">
          <SettingRow id="business" title="Business" value={ws?.name ?? "Your business"}
            chip={status !== "approved" ? <Chip tone={status === "suspended" ? "stop" : "warn"}>{statusText}</Chip> : undefined}>
            {status === "trial" && <p className={`mb-4 ${say}`}>Records are open during the trial. Online payments and AI unlock after approval.</p>}
            {ws?.owner_mobile && <p className="mb-4 text-[0.95rem]">Owner mobile <b className="font-semibold">{ws.owner_mobile}</b>{ws.owner_mobile_verified_at ? " (verified)" : ""}</p>}
            <BusinessDetails name={ws?.name ?? ""} ownerName={ws?.owner_name ?? ""} />
          </SettingRow>

        </Section>
        <Section id="contacting" title="Contacting shops" className="mt-9">
          <SettingRow id="contact-rules" title="Contact hours" chip={<><Chip tone={inside ? "ok" : "muted"}>{inside ? "Open now" : "Closed now"}</Chip><span className="font-semibold tabular-nums">{windowLabel(contactWin)}</span>
            <span className="block max-w-2xl basis-full group-open:hidden"><HoursBar open={contactWin.openMin} close={contactWin.closeMin} now={now} /></span></>}>
            <p className={`mb-4 ${say}`}>When your team may call, visit or send bill links{isAllDay(contactWin) ? "" : " (Bangladesh time)"}. A shop can contact you at any time.</p>
            <ContactRulesForm openHour={isAllDay(contactWin) ? null : Math.floor(contactWin.openMin / 60)} closeHour={isAllDay(contactWin) ? null : Math.ceil(contactWin.closeMin / 60)} now={now} />
          </SettingRow>
          {shopIds.length > 0 && <SettingRow id="permission" action="More" title="Call permission" value={<><b className="font-semibold tabular-nums">{agreed} of {shopIds.length}</b> shops agreed to calls</>}>
            <div aria-hidden="true" className="flex h-5 max-w-xl gap-0.5 overflow-hidden rounded-full">{permission.filter(([, n]) => n > 0).map(([k, n, fill]) => <span key={k} className={`bar-x h-full ${fill}`} style={{ width: `${(n / shopIds.length) * 100}%` }} />)}</div>
            <ul className="mt-2 max-w-xl divide-y divide-hairline">{permission.map(([k, n, fill, href]) => (
              <li key={k}>{n > 0 ? <a href={href} className="flex min-h-11 items-center gap-2.5 text-[0.95rem] hover:text-vault-gold"><span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${fill}`} />{k}<span className="ml-auto font-semibold tabular-nums">{n}</span><span aria-hidden="true">›</span></a>
                : <span className="flex min-h-11 items-center gap-2.5 text-[0.95rem] text-vault-muted"><span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${fill}`} />{k}<span className="ml-auto pr-3 tabular-nums">0</span></span>}</li>))}</ul>
            <p className={`mt-3 ${say}`}>A shop agrees on its own bill link, or you record its answer on the shop&apos;s page. Calls stay blocked until then.</p>
          </SettingRow>}
        </Section>
        <Section id="connections" title="Connections" className="mt-9">

          {bkash && (
            <SettingRow id="payments" action="More" title="bKash payments" chip={<Chip tone={CHIP_TONE[bkash.state]}>{STATE_LABEL[bkash.state]}</Chip>} value={bkash.state === "ok" || bkash.state === "active" ? undefined : <span className="text-vault-muted">Recording cash and bKash by hand works now</span>}>
              <p className={say}>{bkash.detail}</p>
              {bkash.fix && <p className={`mt-2 ${say}`}>{bkash.fix}</p>}
              <p className={`mt-2 ${say}`}>A bKash payment counts only after bKash confirms it. Cash counts only after the owner verifies it.</p>
            </SettingRow>
          )}

          {ai && (
            <SettingRow id="ai" action="More" title="AI assistance" chip={<Chip tone={CHIP_TONE[ai.state]}>{STATE_LABEL[ai.state]}</Chip>} value={ai.state === "not_configured" ? <span className="text-vault-muted">Everything else works without it</span> : undefined}>
              <p className={say}>{ai.detail}</p>
              {ai.fix && <p className={`mt-2 ${ai.state === "auth_failed" ? "text-[0.95rem] font-semibold text-[#8e2318]" : say}`}>{ai.fix}</p>}
              <p className={`mt-2 ${say}`}>Used only by Practice and speech input. AI never confirms agreements, verifies payments or changes balances.</p>
              {ai.state !== "not_configured" && <GroqTestButton failed={ai.state === "error" || ai.state === "auth_failed"} />}
            </SettingRow>
          )}

          <SettingRow id="calls" action="More" title="Automatic calls" chip={<Chip tone="muted">Not connected</Chip>} value={<span className="text-vault-muted">You call from your own phone</span>}>
            <p className={say}>{sample ? "In this sample workspace, automatic calls ring a registered test phone, never a retailer." : "DueMate does not phone your retailers. Call retailer opens your own phone with the number ready, and you save what they said."}</p>
            <p className={`mt-2 ${say}`}>Automatic calls need a licensed phone provider, and each retailer must agree to them first.</p>
          </SettingRow>

          {operator && <SettingRow id="integrations" action="More" title="Server check" chip={<Chip tone={systemBad ? "stop" : "ok"}>{systemBad ? `${systemBad} need${systemBad === 1 ? "s" : ""} attention` : "Ready"}</Chip>}>
            <ul className="-mt-2 divide-y divide-hairline">{system.map((i) => <Row key={i.key} i={i} />)}</ul>
            <p className="mt-2 text-xs text-vault-muted">Same check as <code className="font-mono">npm run doctor</code>. Values are never shown.</p>
          </SettingRow>}
        </Section>
        <a href="/help" className="mt-6 inline-flex min-h-11 items-center gap-2 text-[0.95rem] font-semibold text-vault-gold hover:text-vault-goldsoft"><Icon name="info" />Help and step-by-step answers</a>
        <footer className="mt-4 text-xs text-vault-muted">DueMate v{pkg.version}</footer>
      </Page>
    </>
  );
}
