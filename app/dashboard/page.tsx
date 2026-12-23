import type { ReactNode } from "react";
import { getWorkspace, getPool } from "@/lib/db";
import { trialDaysLeft, workspaceStatus } from "@/lib/workspace";
import OnboardingChecklist from "./OnboardingChecklist";
import { AiCallsToday } from "../AiCalls";
import { aiCallsForToday, aiCallsOn, stationState } from "@/lib/ai-call/calls";
import { dhakaTodayISO, formatDateBD } from "@/lib/dates";
import { dashboardSession } from "./tenant";
import { onboardingProgress } from "@/lib/intelligence-db";
import { moneyByShop, totalPosition, verifiedReceived } from "@/lib/money";
import { todayActions } from "@/lib/today";
import { TopBar } from "./ui";
import { formatTaka } from "@/lib/format";
import { contactStatusForShops } from "@/lib/contact-status";
import { nextShops } from "@/lib/next-shops";
import { Avatar, Card, Chip, Disclosure, Page, PageHeader, moneyCls, secondaryBtn, tableCls, thCls } from "./kit";
import { Icon, type IconName } from "./icons";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Dec 2026 — Today works the list out itself. One job is first, with the reason
// and one button; the rest follow in order; the money and what DueMate is
// already looking after stand beside it. Every line is a count of real rows.
// v0.26.0 — redesigned as tiles + cards: four figures (outstanding,
// overdue, collected this month, commitments due), then what needs the
// user, which retailers to contact (opted-out retailers excluded and
// counted separately), commitments due this week, and the money
// breakdown. The definitions stay in lib/money.ts.
// v0.25.0 — Today. Two questions, in this order:
//   1. Where does the money stand? Every figure is defined in a line and
//      links to the rows behind it (definitions: lib/money.ts).
//   2. What needs a person today? Counts of real rows (lib/today.ts).
// No chart, no repeated statistic, no invented activity.
const cardLink = "text-sm font-semibold text-vault-gold hover:text-vault-goldsoft";
const row = "border-b border-hairline last:border-b-0 hover:bg-[#f7f9f8] [&>td]:align-middle";
const nameLink = "flex min-h-10 flex-wrap items-center gap-x-2 gap-y-1 rounded font-semibold hover:text-vault-goldsoft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold";

const JOBS: { href: string; icon: IconName; en: string; bn: string }[] = [
  { href: "/dashboard/queue", icon: "phone", en: "Ask for dues", bn: "বাকি টাকা চান" },
  { href: "/dashboard/settlement#record", icon: "money", en: "Write down cash", bn: "টাকা পেয়েছি, লিখি" },
  { href: "/dashboard/add-records", icon: "shop", en: "Add a shop or bill", bn: "দোকান বা বিল যোগ" },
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

/** One line of the money panel: colour key, words, amount. */
function moneyLine(href: string, dot: string, label: string, amount: number) {
  return (
    <li><a href={href} className="flex min-h-11 items-center gap-2.5 text-[0.92rem] hover:text-vault-gold">
      <span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${dot}`} /><span className="min-w-0 flex-1">{label}</span>
      <span className="whitespace-nowrap font-mono font-semibold tabular-nums">{formatTaka(amount)}</span></a></li>
  );
}

export default async function Today() {
  const session = await dashboardSession({ userId: true });
  const { distributorId, role } = session;
  const todayISO = dhakaTodayISO();
  const monthStart = todayISO.slice(0, 8) + "01";
  const [byShop, received, actions, workspace, onboarding, next] = await Promise.all([
    moneyByShop(distributorId, todayISO),
    verifiedReceived(distributorId, monthStart, todayISO),
    todayActions(distributorId, todayISO, session.userId),
    distributorId > 0 ? getWorkspace(distributorId) : null,
    distributorId > 0 ? onboardingProgress(distributorId) : null,
    nextShops(distributorId, todayISO),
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
  const [contact, dueCommitments] = await Promise.all([
    contactStatusForShops(distributorId, overdueShops.map(([id]) => id)),
    distributorId > 0 ? getPool().query(`SELECT p.id, p.amount, p.promised_date::text AS d, i.number, s.id AS shop_id, s.name
        FROM promises p JOIN invoices i ON i.id=p.invoice_id JOIN shops s ON s.id=i.shop_id
       WHERE i.distributor_id=$1 AND p.status='LOCKED' AND p.promised_date <= ($2::date + 7)
       ORDER BY p.promised_date, p.amount DESC, p.id LIMIT 6`, [distributorId, todayISO]) : { rows: [] },
  ]);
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
  const share = (n: number) => `${m.owed > 0 ? (n / m.owed) * 100 : 0}%`;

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
          {JOBS.map((j, k) => {
            const main = !owing && !showChecklist && k === 2;
            return (
              <a key={j.href} href={j.href} className={`flex min-h-[4.75rem] flex-col items-center justify-center gap-1.5 rounded-xl border px-1.5 text-center text-[0.86rem] font-semibold leading-tight transition-colors sm:min-h-11 sm:flex-row sm:gap-2 sm:rounded-full sm:px-4 sm:text-[0.95rem] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold focus-visible:ring-offset-2 ${main ? "border-vault-gold bg-vault-gold text-white hover:bg-vault-goldsoft" : "border-transparent bg-[#eef3f0] text-vault-ink hover:bg-accent-soft"}`}>
                <Icon name={j.icon} className={`h-[18px] w-[18px] ${main ? "" : "text-vault-gold"}`} />{j.en}<span lang="bn" className={`font-normal max-sm:hidden ${main ? "text-white/85" : "text-vault-muted"}`}>{j.bn}</span>
              </a>
            );
          })}
        </nav>

        {!owing && setup}

        <div className="mt-6 grid grid-cols-[minmax(0,1fr)] items-start gap-x-8 gap-y-8 min-[1100px]:grid-cols-[minmax(0,1fr)_340px]">
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-8">
            <section id="needs-action" aria-labelledby="needs-action-h" className="min-w-0 scroll-mt-4">
              <h2 id="needs-action-h" className="sr-only">Needs action</h2>
              {top ? (
                <div className="rounded-2xl bg-accent-deep p-5 text-white sm:p-7">
                  <p className="flex flex-wrap items-center gap-x-2 text-[0.92rem] font-medium text-accent-sun">Do this first <span lang="bn" className="text-white/75">আগে এটি করুন</span></p>
                  <p className="mt-2 text-[1.45rem] font-bold leading-snug tracking-[-0.02em] [overflow-wrap:anywhere] sm:text-[1.75rem]">
                    {topAsk ? <>Ask {topAsk.shopName} for {formatTaka(topAsk.remaining)}</> : top.title}
                  </p>
                  <p className="mt-1.5 text-[0.98rem] text-white/80">
                    {topAsk ? <>Bill {topAsk.number}, {late(topAsk.days)}.{topAsk.phone ? "" : " No phone number, so visit the shop."}{next.closed ? ` ${next.closed}` : ""}</>
                      : <>{top.amount ? `${formatTaka(top.amount)} in total. ` : ""}{top.key === "cash" ? "The bills go down only after you say the money arrived." : ""}</>}
                  </p>
                  <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2">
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

              {rest.length > 0 && <>
                <h3 className="mt-7 text-[1.1rem] font-bold">Then these <span className="font-normal text-vault-muted">{rest.length}</span></h3>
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
              </>}
            </section>

            {aiOn && <AiCallsToday first={aiCalls} station={stationState()} today={todayISO} />}

            {dueCommitments.rows.length > 0 && <Card id="due" className="overflow-hidden" title="Promised this week" actions={<a href="/dashboard/promises#confirmed" className={cardLink}>All promises →</a>}>
              <div className="-mx-4 -my-3">
                <table className={tableCls}>
                  <thead><tr><th scope="col" className={thCls + " pl-4"}>Retailer</th><th scope="col" className={thCls + " hidden sm:table-cell"}>Bill</th><th scope="col" className={thCls}>Date</th><th scope="col" className={thCls + " pr-4 text-right"}>Amount</th></tr></thead>
                  <tbody>
                    {dueCommitments.rows.map((r) => (
                      <tr key={r.id} className={row}>
                        <td className="px-3 py-1.5 pl-4"><a className={nameLink} href={`/dashboard/shops/${r.shop_id}`}><span className="max-sm:hidden"><Avatar size="sm" name={String(r.name)} /></span>{r.name}</a></td>
                        <td className="hidden whitespace-nowrap px-3 text-vault-muted sm:table-cell">{r.number}</td>
                        <td className="whitespace-nowrap px-3">{String(r.d) < todayISO ? <Chip tone="stop">Missed {formatDateBD(String(r.d))}</Chip> : String(r.d) === todayISO ? <Chip tone="info">Today</Chip> : formatDateBD(String(r.d))}</td>
                        <td className={`whitespace-nowrap px-3 pr-4 font-semibold ${moneyCls}`}>{formatTaka(Number(r.amount))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>}
          </div>

          <aside className="grid min-w-0 gap-6 min-[1100px]:sticky min-[1100px]:top-6">
            <section id="money-position" aria-labelledby="money-h" className="scroll-mt-4 rounded-2xl border border-hairline px-5 py-5">
              <h2 id="money-h" className="text-[0.95rem] font-semibold">Owed to you <span className="sr-only">— Money position</span></h2>
              <p className="mt-0.5 font-mono text-[2.1rem] font-bold leading-tight tracking-[-0.035em] tabular-nums">{formatTaka(m.owed)}</p>
              <p className="text-sm text-vault-muted">{shopsOwing === 0 ? "No shop owes money" : `by ${shopsOwing} shop${shopsOwing === 1 ? "" : "s"}`}</p>
              {m.owed > 0 && <>
                <div aria-hidden="true" className="mt-4 flex h-3 gap-0.5 overflow-hidden rounded-full">
                  {[[m.overdue, "bg-[#f0b429]"], [notDue, "bg-[#5bb98b]"], [paused, "bg-[#e07a6b]"]].map(([n, c]) => Number(n) > 0 && <span key={String(c)} className={`h-full min-w-1.5 ${c}`} style={{ width: share(Number(n)) }} />)}
                </div>
                <ul className="mt-2">
                  {moneyLine("/dashboard/queue", "bg-[#f0b429]", "Late", m.overdue)}
                  {moneyLine("/dashboard/retailers", "bg-[#5bb98b]", "Not due yet", notDue)}
                  {paused > 0 && moneyLine("/dashboard/retailers?show=hold", "bg-[#e07a6b]", "Has a problem", paused)}
                  {m.disputed > 0 && m.on_hold > 0 && <li className="-mt-1 pb-2 pl-5 text-xs text-vault-muted">{formatTaka(m.disputed)} disputed, {formatTaka(m.on_hold)} on hold with it</li>}
                </ul>
              </>}
              <ul className="mt-2 border-t border-hairline pt-2">
                {moneyLine("/dashboard/settlement", "bg-vault-gold", `Received in ${monthLabel}`, received.amount)}
                {m.reported > 0 && moneyLine("/dashboard/settlement#verify", "bg-[#f0b429]", "Reported, not checked", m.reported)}
                {m.committed > 0 && moneyLine("/dashboard/promises#confirmed", "bg-[#6b93d6]", "Promised, not paid", m.committed)}
              </ul>
              <Disclosure summary="How this is counted" className="mt-1"><p>Owed = late + not due yet + has a problem. Reported cash and promises are not money yet and are never added.</p>{paused > 0 && <p>Dispute — bill paused: nobody asks for that money until it is decided.</p>}</Disclosure>
            </section>

            {auto.length > 0 && (
              <section aria-labelledby="auto-h" className="rounded-2xl bg-[#f1f6fd] px-5 py-5">
                <h2 id="auto-h" className="text-[1.02rem] font-bold">DueMate is looking after</h2>
                <ul className="mt-2.5 grid gap-2.5 text-[0.92rem] leading-snug">
                  {auto.map((x) => <li key={x} className="flex gap-2.5"><Icon name="check" className="mt-px h-[18px] w-[18px] text-[#2c4a8a]" /><span>{x}</span></li>)}
                </ul>
                {optedOutOverdue > 0 && <a className={`mt-2 inline-flex min-h-11 items-center ${cardLink}`} href="/dashboard/retailers?show=nocontact">Shops not to contact →</a>}
              </section>
            )}
          </aside>
        </div>

        {owing && setup}
      </Page>
    </>
  );
}
