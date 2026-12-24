import type { ReactNode } from "react";
import { getWorkspace } from "@/lib/db";
import { trialDaysLeft, workspaceStatus } from "@/lib/workspace";
import OnboardingChecklist from "./OnboardingChecklist";
import { AiCallsToday } from "../AiCalls";
import { aiCallsForToday, aiCallsOn, stationState } from "@/lib/ai-call/calls";
import { dhakaTodayISO } from "@/lib/dates";
import { addDaysISO } from "@/lib/date-input";
import { agreedDates, receivedByDay } from "@/lib/insights";
import { canViewOfficeReports } from "@/lib/roles";
import { dashboardSession } from "./tenant";
import { onboardingProgress } from "@/lib/intelligence-db";
import { moneyByShop, totalPosition, verifiedReceived } from "@/lib/money";
import { todayActions } from "@/lib/today";
import { TopBar } from "./ui";
import { formatTaka } from "@/lib/format";
import { contactStatusForShops } from "@/lib/contact-status";
import { nextShops } from "@/lib/next-shops";
import { Avatar, Disclosure, Page, PageHeader, Section, secondaryBtn } from "./kit";
import { Bars, DayStrip, Split } from "./charts";
import { Icon, type IconName } from "./icons";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Today, top to bottom: the one job to do first; how much is owed, as one
// bar whose parts open their list; the other jobs beside what came in; then
// the coming week. Every line and every bar is a count of real rows
// (lib/money.ts, lib/today.ts, lib/insights.ts).
const cardLink = "text-sm font-semibold text-vault-gold hover:text-vault-goldsoft";
const JOBS: { href: string; icon: IconName; en: string; bn: string; look: string }[] = [
  { href: "/dashboard/queue", icon: "phone", en: "Ask for dues", bn: "বাকি টাকা চান", look: "bg-[#0b6877]" },
  { href: "/dashboard/settlement#record", icon: "money", en: "Write down cash", bn: "টাকা পেয়েছি, লিখি", look: "bg-[#0b7a54]" },
  { href: "/dashboard/add-records", icon: "shop", en: "Add a shop or bill", bn: "দোকান বা বিল যোগ", look: "bg-[#7a3a96]" },
];

// What each kind of job looks like. One colour, one meaning: green ask,
// yellow money to check, blue a date, red a problem.
const GREEN = "bg-[#dcf3e7] text-[#0a6646]", YELLOW = "bg-[#fdeeb9] text-[#7a4a00]", BLUE = "bg-[#e0eafb] text-[#2c4a8a]", RED = "bg-[#fbe1dd] text-[#a1261b]";
const KIND: Record<string, [icon: IconName, tint: string, verb: string]> = {
  cash: ["money", YELLOW, "Check cash"], "bkash-pending": ["clock", YELLOW, "See"], notes: ["receipt", YELLOW, "Review"],
  "disputes-mine": ["alert", RED, "Open"], "disputes-unassigned": ["alert", RED, "Open"], help: ["users", RED, "Open"], "commitments-missed": ["calendar", RED, "See who"],
  "commitments-today": ["calendar", BLUE, "See who"], ours: ["calendar", BLUE, "Open"], proposals: ["clock", BLUE, "See"],
  callbacks: ["phone", GREEN, "See who"], visits: ["route", BLUE, "Review"],
};
const late = (d: number) => (d > 0 ? `${d} day${d === 1 ? "" : "s"} late` : "due today");

const dayName = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { ...o, timeZone: "UTC" });

/** Money that is not part of the owed bar: colour key, words, amount. */
const BESIDE = { ok: ["border-[#cfe8da] bg-[#eef8f2]", "text-[#0a6646]"], warn: ["border-[#f0dfae] bg-[#fff8e4]", "text-[#8a5200]"], info: ["border-[#cfdcef] bg-[#f1f6fd]", "text-[#24466b]"] } as const;
function besides(href: string, tone: keyof typeof BESIDE, icon: IconName, label: string, amount: number) {
  const [box, ink] = BESIDE[tone];
  return (
    <li><a href={href} className={`flex h-full min-h-14 items-center gap-3 rounded-xl border px-3.5 py-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold ${box}`}>
      <Icon name={icon} className={`h-6 w-6 shrink-0 ${ink}`} />
      <span className="min-w-0 max-sm:flex max-sm:flex-1 max-sm:items-center max-sm:justify-between max-sm:gap-3"><span className="block text-[0.88rem] text-vault-ink">{label}</span>
      <span className={`block whitespace-nowrap font-mono text-[1.15rem] font-bold tabular-nums sm:text-[1.3rem] ${ink}`}>{formatTaka(amount)}</span></span></a></li>
  );
}

export default async function Today() {
  const session = await dashboardSession({ userId: true });
  const { distributorId, role } = session;
  const todayISO = dhakaTodayISO();
  const monthStart = todayISO.slice(0, 8) + "01";
  const [byShop, received, actions, workspace, onboarding, next, days, agreed] = await Promise.all([
    moneyByShop(distributorId, todayISO),
    verifiedReceived(distributorId, monthStart, todayISO),
    todayActions(distributorId, todayISO, session.userId),
    distributorId > 0 ? getWorkspace(distributorId) : null,
    distributorId > 0 ? onboardingProgress(distributorId) : null,
    nextShops(distributorId, todayISO),
    receivedByDay(distributorId, addDaysISO(todayISO, -13), todayISO),
    agreedDates(distributorId, todayISO, addDaysISO(todayISO, 7)),
  ]);
  const aiOn = await aiCallsOn(distributorId), aiCalls = aiOn ? await aiCallsForToday(distributorId) : [];
  const m = totalPosition(byShop.values());
  // One filled button on the page: setup until there is money to follow up.
  const owing = m.owed > 0;
  const shopsOwing = [...byShop.values()].filter((p) => p.owed > 0).length;
  const mine = actions.filter((a) => !a.roles || a.roles.includes(role));
  const dayLabel = new Date(`${todayISO}T12:00:00+06:00`).toLocaleDateString("en-GB", {
    weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Dhaka",
  });
  const monthLabel = new Date(`${todayISO}T12:00:00+06:00`).toLocaleDateString("en-GB", { month: "long", timeZone: "Asia/Dhaka" });

  const checklist = onboarding?.steps.map((s) => ({ label: s.label, hint: s.done ? s.evidence : s.hint, href: s.href, done: s.done })) ?? [];
  const showChecklist = role === "admin" && !!workspace && !workspace.onboarding_dismissed_at && checklist.some((i) => !i.done);
  const status = workspaceStatus(workspace);
  const statusLine = status === "trial"
    ? trialDaysLeft(workspace) > 0 ? `Trial · ${trialDaysLeft(workspace)} day(s) left` : "Trial ended — your records stay open"
    : status === "suspended" ? "Workspace suspended — contact DueMate support" : "";

  // Opted-out retailers are counted apart, never listed as a to-do.
  const overdueShops = [...byShop.entries()].filter(([, p]) => p.overdue > 0).sort((a, b) => b[1].overdue - a[1].overdue || a[0] - b[0]);
  const contact = await contactStatusForShops(distributorId, overdueShops.map(([id]) => id));
  const optedOutOverdue = overdueShops.filter(([id]) => contact.get(id)?.optedOut).length;

  // One list of jobs. Money to check comes first, because those bills wait for
  // it; then the shops to ask; then everything else that needs a person.
  type Job = { key: string; icon: IconName | null; tint: string; title: string; why: ReactNode; amount?: number; href: string; verb: string };
  const jobOf = (a: (typeof mine)[number]): Job => {
    const [icon, tint, verb] = KIND[a.key] ?? ["arrow", BLUE, "Open"];
    return { key: a.key, icon, tint, title: a.text, why: null, amount: a.amount || undefined, href: a.href, verb };
  };
  const first = mine.filter((a) => a.key === "cash"), others = mine.filter((a) => a.key !== "cash" && a.key !== "bkash-pending" && a.key !== "proposals");
  const later = mine.filter((a) => a.key === "bkash-pending" || a.key === "proposals");
  const jobs: Job[] = [...first.map(jobOf),
    ...next.list.map((n): Job => ({ key: `ask-${n.invoiceId}`, icon: null, tint: "", title: n.shopName, amount: n.remaining,
      why: <>{n.number} · <span className={n.days > 0 ? "font-medium text-[#8a5200]" : ""}>{late(n.days)}</span>{n.phone ? "" : " · no phone number, visit"}</>,
      href: `/dashboard/follow-up/${n.invoiceId}`, verb: next.closed ? "View" : "Ask" })),
    ...others.map(jobOf), ...later.map(jobOf)];
  const [top, ...rest] = jobs;
  const topAsk = top && !top.icon ? next.list[0] : null;

  // What is taken care of without anyone, in this workspace, right now.
  const notDue = Math.max(0, m.collectible - m.overdue), paused = m.disputed + m.on_hold;
  const auto = [
    m.overdue_invoices > 0 && `Late bills put in order, oldest first`,
    notDue > 0 && `${formatTaka(notDue)} not due yet — each bill comes here on its day`,
    m.committed > 0 && `${formatTaka(m.committed)} in agreed dates — you are told if one is missed`,
    paused > 0 && `${formatTaka(paused)} with a problem kept off the asking list`,
    optedOutOverdue > 0 && `Contact blocked for ${optedOutOverdue} shop${optedOutOverdue === 1 ? "" : "s"} that asked for it`,
  ].filter((x): x is string => !!x);

  const office = canViewOfficeReports(role);
  const bars = days.map((d, k) => ({ key: d.day, mark: (days.length - 1 - k) % 2 === 0, label: dayName(d.day, { day: "numeric" }), name: dayName(d.day, { weekday: "short", day: "numeric", month: "short" }), value: d.amount,
    note: d.count ? `${d.count} payment${d.count === 1 ? "" : "s"}` : undefined, href: d.amount > 0 && office ? `/dashboard/settlement#day-${d.day}` : undefined }));
  const week = Array.from({ length: 8 }, (_, k) => {
    const iso = addDaysISO(todayISO, k);
    return { iso, weekday: k === 0 ? "Today" : dayName(iso, { weekday: "short" }), day: dayName(iso, { day: "numeric" }), name: dayName(iso, { weekday: "long", day: "numeric", month: "long" }),
      items: agreed.list.filter((p) => p.day === iso).map((p) => ({ key: String(p.id), title: p.shopName, sub: p.number, amount: p.amount, href: `/dashboard/shops/${p.shopId}`, tone: "info" as const })) };
  });
  const anyMoney = owing || received.amount > 0 || m.reported > 0;

  // A business with money owed works first; setup waits below.
  const setup = showChecklist && workspace && (
    <div className="mt-6">
      <OnboardingChecklist businessName={workspace.name} statusLine="Set up DueMate in four steps." items={checklist} canDismiss primary={!owing} />
    </div>
  );

  return (
    <>
      <TopBar section="overview" hideTitle />
      <Page>
        <PageHeader title="Today" sub={<>{dayLabel}{statusLine && ` · ${statusLine}`}</>} />

        <nav aria-label="Daily jobs" className="mt-4 grid grid-cols-3 gap-2 sm:flex sm:flex-wrap">
          {JOBS.map((j) => (
            <a key={j.href} href={j.href} className="flex min-h-[6.5rem] flex-col items-center justify-start gap-2 rounded-xl border border-hairline bg-surface px-1.5 py-3 text-center text-[0.86rem] font-semibold leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold focus-visible:ring-offset-2 sm:min-h-[4.25rem] sm:flex-1 sm:flex-row sm:gap-3.5 sm:px-4 sm:py-2.5 sm:text-left sm:text-base">
              <span aria-hidden="true" className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg text-white ${j.look}`}><Icon name={j.icon} className="h-5 w-5" /></span>
              <span>{j.en}<span lang="bn" className="block text-[0.86rem] font-normal text-vault-muted max-sm:hidden">{j.bn}</span></span>
            </a>
          ))}
        </nav>

        {!owing && setup}

        <section id="needs-action" aria-labelledby="needs-action-h" className="mt-6 scroll-mt-4">
          <h2 id="needs-action-h" className="sr-only">Needs action</h2>
          {top ? (
            <div className="rounded-2xl bg-accent-deep p-5 text-white sm:flex sm:items-center sm:justify-between sm:gap-8 sm:px-7 sm:py-6">
              <div className="min-w-0"><p className="flex flex-wrap items-center gap-x-2 text-[0.92rem] font-medium text-accent-sun">Do this first <span lang="bn" className="text-white/75">আগে এটি করুন</span></p>
              <p className="mt-2 text-[1.45rem] font-bold leading-snug tracking-[-0.02em] [overflow-wrap:anywhere] sm:text-[1.75rem]">
                {topAsk ? <>Ask {topAsk.shopName} for {formatTaka(topAsk.remaining)}</> : top.title}
              </p>
              <p className="mt-1.5 text-[0.98rem] text-white/80">
                {topAsk ? <>Bill {topAsk.number}, {late(topAsk.days)}.{topAsk.phone ? "" : " No phone number, so visit the shop."}{next.closed ? ` ${next.closed}` : ""}</>
                  : <>{top.amount ? `${formatTaka(top.amount)} in total. ` : ""}{top.key === "cash" ? "The bills go down only after you say the money arrived." : ""}</>}
              </p></div>
              <div className="mt-5 flex shrink-0 flex-wrap items-center gap-x-5 gap-y-2 sm:mt-0 sm:flex-row-reverse">
                <a href={top.href} className="inline-flex min-h-12 items-center justify-center rounded-lg bg-accent-sun px-6 text-base font-bold text-accent-deep transition-colors hover:bg-[#ffd95e] focus-visible:outline-accent-sun">{topAsk ? (next.closed ? "Open the bill" : "Follow up") : top.verb}</a>
                {topAsk && <a href={`/dashboard/shops/${topAsk.shopId}`} className="inline-flex min-h-11 items-center font-semibold text-white/90 hover:text-white focus-visible:outline-accent-sun">See the shop</a>}
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-[#cfe8da] bg-[#eef8f2] p-5 sm:p-7">
              <p className="text-[1.35rem] font-bold tracking-[-0.02em] text-[#0a6646]">All clear</p>
              <p className="mt-1 text-[0.98rem]">{aiCalls.length ? "Nothing else is waiting for you." : "Nothing is waiting for you. New jobs appear here by themselves."}</p>
            </div>
          )}
        </section>

        {anyMoney && (
          <section id="money-position" aria-labelledby="money-h" className="mt-5 scroll-mt-4 rounded-2xl border border-hairline px-5 py-5 sm:px-7 sm:py-6">
            <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-1">
              <div>
                <h2 id="money-h" className="text-[1.05rem] font-semibold">Owed to you <span className="sr-only">— Money position</span></h2>
                <p className="font-mono text-[2.5rem] font-bold leading-tight tracking-[-0.04em] tabular-nums sm:text-[3.1rem]">{formatTaka(m.owed)}</p>
              </div>
              <a href="/dashboard/retailers" className={`inline-flex min-h-11 items-center ${cardLink}`}>{shopsOwing === 0 ? "No shop owes money" : `By ${shopsOwing} shop${shopsOwing === 1 ? "" : "s"}`} →</a>
            </div>
            {owing && <div className="mt-3"><Split big parts={[
              { key: "late", label: "Late", value: m.overdue, tone: "warn", href: "/dashboard/queue" },
              { key: "soon", label: "Not due yet", value: notDue, tone: "muted", href: "/dashboard/retailers" },
              { key: "stop", label: "Has a problem", value: paused, tone: "stop", href: "/dashboard/retailers?show=hold",
                note: m.disputed > 0 && m.on_hold > 0 ? `${formatTaka(m.disputed)} disputed, ${formatTaka(m.on_hold)} on hold with it` : undefined },
            ]} /></div>}
            <ul className="mt-4 grid gap-2.5 sm:grid-cols-3" aria-label="Not part of the owed total">
              {besides("/dashboard/settlement", "ok", "check", `Received in ${monthLabel}`, received.amount)}
              {besides("/dashboard/settlement#verify", "warn", "clock", "Reported, not checked", m.reported)}
              {besides("/dashboard/promises#confirmed", "info", "calendar", "Promised, not paid", m.committed)}
            </ul>
            <Disclosure summary="How this is counted" className="mt-2"><p>Owed = late + not due yet + has a problem. Reported cash and promises are not money yet and are never added.</p>{paused > 0 && <p>Dispute — bill paused: nobody asks for that money until it is decided.</p>}</Disclosure>
          </section>
        )}

        {/* Phone: AI results, jobs, what came in. Wide: jobs left, the rest right. */}
        <div className="mt-7 grid grid-cols-[minmax(0,1fr)] items-start gap-x-8 empty:hidden max-[1099px]:gap-y-7 min-[1100px]:grid-cols-[minmax(0,1fr)_360px] min-[1100px]:grid-rows-[auto_1fr]">
          {aiOn && <div className="min-w-0 empty:hidden min-[1100px]:col-start-2 [&>*]:!mt-0 min-[1100px]:[&>*]:!mb-6"><AiCallsToday owner={role === "admin"} first={aiCalls} station={stationState()} today={todayISO} /></div>}
          {rest.length > 0 && <section aria-label="More jobs" className="min-w-0 min-[1100px]:col-start-1 min-[1100px]:row-span-2 min-[1100px]:row-start-1">
            <h2 className="text-[1.1rem] font-bold">Then these <span className="font-normal text-vault-muted">{rest.length}</span></h2>
            <ul className="mt-1.5 divide-y divide-hairline border-b border-hairline">
              {rest.map((j) => (
                <li key={j.key} className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-0.5 py-3 sm:grid-cols-[2.5rem_minmax(0,1fr)_auto_6.5rem]">
                  {j.icon ? <span aria-hidden="true" className={`grid h-10 w-10 place-items-center rounded-full ${j.tint}`}><Icon name={j.icon} /></span> : <Avatar name={j.title} />}
                  <span className="min-w-0 text-[0.98rem] leading-snug"><span className={j.why ? "block font-semibold" : "block font-medium"}>{j.title}</span>{j.why && <span className="block text-sm text-vault-muted">{j.why}</span>}</span>
                  {j.amount ? <span className="whitespace-nowrap text-right font-mono text-[1.02rem] font-semibold tabular-nums max-sm:col-start-2 max-sm:row-start-2 max-sm:text-left">{formatTaka(j.amount)}</span> : <span className="max-sm:hidden" />}
                  <a href={j.href} aria-label={`${j.verb}: ${j.title}`} className={`${j.icon ? secondaryBtn : `${secondaryBtn} !border-[#bfe0cf] !bg-[#eef8f2] !text-[#0a6646] hover:!border-vault-gold`} w-full max-sm:col-start-3 max-sm:row-start-1 ${j.amount ? "max-sm:row-span-2" : ""}`}>{j.verb}</a>
                </li>
              ))}
            </ul>
            <p className="mt-2"><a href="/dashboard/queue" className={`inline-flex min-h-11 items-center ${cardLink}`}>Everyone to contact →</a></p>
          </section>}
          {(anyMoney || auto.length > 0) && <div className={`grid min-w-0 gap-5 ${rest.length > 0 ? "min-[1100px]:col-start-2" : "min-[1100px]:col-span-2"}`}>
            <section aria-label="Money received in the last 14 days" className="rounded-2xl border border-hairline px-5 py-4">
              <Bars title="Received in the last 14 days" bars={bars} empty="No checked money in the last 14 days." />
            </section>
            {auto.length > 0 && (
              <section aria-label="DueMate is looking after" className="rounded-2xl bg-[#f1f6fd] px-5 py-2">
                <Disclosure summary={`DueMate is looking after ${auto.length} thing${auto.length === 1 ? "" : "s"}`}>
                  <ul className="grid gap-2 pb-2 text-[0.92rem] leading-snug text-vault-ink">
                    {auto.map((x) => <li key={x} className="flex gap-2.5"><Icon name="check" className="mt-px h-[18px] w-[18px] text-[#2c4a8a]" /><span>{x}</span></li>)}
                  </ul>
                  {optedOutOverdue > 0 && <a className={`inline-flex min-h-11 items-center ${cardLink}`} href="/dashboard/retailers?show=nocontact">Shops not to contact →</a>}
                </Disclosure>
              </section>
            )}
          </div>}
        </div>

        {(agreed.list.length > 0 || agreed.missed.count > 0) && (
          <Section id="due" tone="info" title="Promised this week" className="mt-9" actions={<a href="/dashboard/promises#confirmed" className={`inline-flex min-h-11 items-center ${cardLink}`}>All promises →</a>}>
            {agreed.missed.count > 0 && <a href="/dashboard/promises#missed" className="mt-3 flex min-h-12 items-center justify-between gap-3 rounded-xl border border-[#f3cfc9] bg-[#fdf3f1] px-4 py-2 text-[0.95rem] text-[#a1261b] transition-colors hover:border-[#d9604f] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold">
              <span><b className="font-semibold">Earlier:</b> {agreed.missed.count} date{agreed.missed.count === 1 ? "" : "s"} passed without a payment</span><span className="whitespace-nowrap font-mono font-semibold tabular-nums">{formatTaka(agreed.missed.amount)}<span aria-hidden="true" className="ml-2 font-vault">→</span></span></a>}
            <div className="mt-3"><DayStrip days={week} empty="No promise for this day." /></div>
          </Section>
        )}

        {owing && setup}
      </Page>
    </>
  );
}
