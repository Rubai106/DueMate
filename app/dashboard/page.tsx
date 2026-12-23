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
import { Avatar, Card, Chip, Empty, Page, PageHeader, StatTile, moneyCls, tableCls, thCls } from "./kit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// v0.28.0 — reads top to bottom: how much, what needs a person, who to
// contact next to what is promised, then the breakdown in one strip. The two
// lists are tables with one line per row (the column says "Overdue" once).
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
// Eleven-character amounts (৳1,17,52,450) must fit half a 360px screen.
const fig = (v: string | number) => <span className="text-[1.1rem] sm:text-[1.45rem]">{v}</span>;
const cardLink = "text-sm font-semibold text-vault-gold hover:text-vault-goldsoft";
const rowLink = "hover:bg-[#f7f9f8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-vault-gold";
const row = "border-b border-hairline last:border-b-0 hover:bg-[#f7f9f8] [&>td]:align-middle";
const nameLink = "flex min-h-10 flex-wrap items-center gap-x-2 gap-y-1 rounded font-semibold hover:text-vault-goldsoft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold";

const JOBS: { href: string; en: string; bn: string }[] = [
  { href: "/dashboard/queue", en: "Ask for dues", bn: "বাকি টাকা চান" },
  { href: "/dashboard/settlement#record", en: "Write down cash", bn: "টাকা পেয়েছি, লিখি" },
  { href: "/dashboard/add-records", en: "Add a shop or bill", bn: "দোকান বা বিল যোগ" },
];

/** One figure of the money strip: label left / amount right on phones, stacked from md. */
function figure(href: string | null, label: string, amount: number, op?: string) {
  return (
    <div className="flex items-center justify-between gap-3 md:block">
      <dt className="text-sm md:text-xs">{href ? <a href={href} className="inline-flex min-h-11 items-center text-vault-muted hover:text-vault-gold md:min-h-0">{label}</a> : <b className="inline-flex min-h-11 items-center font-semibold md:min-h-0">{label}</b>}</dt>
      <dd className={`whitespace-nowrap font-mono tabular-nums md:mt-1 md:text-[1.05rem] ${href ? "" : "font-semibold"}`}>{op && <span aria-hidden="true" className="mr-1.5 text-vault-muted">{op}</span>}{formatTaka(amount)}</dd>
    </div>
  );
}

export default async function Today() {
  const session = await dashboardSession({ userId: true });
  const { distributorId, role } = session;
  const todayISO = dhakaTodayISO();
  const monthStart = todayISO.slice(0, 8) + "01";
  const [byShop, received, actions, workspace, onboarding] = await Promise.all([
    moneyByShop(distributorId, todayISO),
    verifiedReceived(distributorId, monthStart, todayISO),
    todayActions(distributorId, todayISO, session.userId),
    distributorId > 0 ? getWorkspace(distributorId) : null,
    distributorId > 0 ? onboardingProgress(distributorId) : null,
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

  // Attention list: the most overdue retailers who MAY be contacted
  // (opted-out retailers are listed separately, never as a to-do).
  const overdueShops = [...byShop.entries()].filter(([, p]) => p.overdue > 0).sort((a, b) => b[1].overdue - a[1].overdue || a[0] - b[0]);
  const [contact, names, dueCommitments] = await Promise.all([
    contactStatusForShops(distributorId, overdueShops.slice(0, 40).map(([id]) => id)),
    distributorId > 0 ? getPool().query("SELECT id, name FROM shops WHERE distributor_id=$1", [distributorId]) : { rows: [] },
    distributorId > 0 ? getPool().query(`SELECT p.id, p.amount, p.promised_date::text AS d, i.number, s.id AS shop_id, s.name
        FROM promises p JOIN invoices i ON i.id=p.invoice_id JOIN shops s ON s.id=i.shop_id
       WHERE i.distributor_id=$1 AND p.status='LOCKED' AND p.promised_date <= ($2::date + 7)
       ORDER BY p.promised_date, p.amount DESC, p.id LIMIT 6`, [distributorId, todayISO]) : { rows: [] },
  ]);
  const nameOf = new Map(names.rows.map((r) => [Number(r.id), String(r.name)]));
  const attention = overdueShops.filter(([id]) => !contact.get(id)?.optedOut).slice(0, 6);
  const optedOutOverdue = overdueShops.filter(([id]) => contact.get(id)?.optedOut).length;
  const dueToday = dueCommitments.rows.filter((r) => String(r.d) <= todayISO);

  // A business with money owed works first; setup waits below the figures.
  const setup = showChecklist && workspace && (
    <div className="mt-4">
      <OnboardingChecklist businessName={workspace.name} statusLine="Set up DueMate in four steps." items={checklist} canDismiss primary={!owing} />
    </div>
  );

  return (
    <>
      <TopBar section="overview" hideTitle />
      <Page>
        <PageHeader title="Today" sub={<>{dayLabel}{statusLine && ` · ${statusLine}`}</>} />

        {!owing && setup}

        {/* The three jobs of a working day, in English and Bangla. */}
        <nav aria-label="Daily jobs" className="mt-4 grid gap-2.5 sm:grid-cols-3 sm:gap-3">
          {JOBS.map((j, k) => {
            const main = k === (owing ? 0 : 2) && (owing || !showChecklist);
            return (
              <a key={j.href} href={j.href} className={`flex min-h-[4.5rem] items-center justify-between gap-3 rounded-xl border px-5 py-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold focus-visible:ring-offset-2 ${main ? "border-vault-gold bg-vault-gold text-white hover:bg-vault-goldsoft" : "border-hairline bg-surface text-vault-ink hover:border-vault-gold"}`}>
                <span className="min-w-0"><span className="block text-[1.1rem] font-bold leading-tight tracking-[-0.01em]">{j.en}</span><span lang="bn" className={`mt-0.5 block text-[0.95rem] ${main ? "text-white/90" : "text-vault-muted"}`}>{j.bn}</span></span>
                <span aria-hidden="true" className={`text-xl ${main ? "text-accent-sun" : "text-vault-gold"}`}>→</span>
              </a>
            );
          })}
        </nav>

        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          <StatTile label="Owed to you" strong value={fig(formatTaka(m.owed))} hint={`${shopsOwing} retailer${shopsOwing === 1 ? " owes" : "s owe"} money`} href="/dashboard/retailers" />
          <StatTile label="Late" value={fig(formatTaka(m.overdue))} tone={m.overdue > 0 ? "warn" : undefined} hint={`${m.overdue_invoices} late bill${m.overdue_invoices === 1 ? "" : "s"}`} href="/dashboard/queue" />
          <StatTile label={`Received in ${monthLabel}`} value={fig(formatTaka(received.amount))} tone={received.amount > 0 ? "ok" : undefined} hint={`${received.count} confirmed payment${received.count === 1 ? "" : "s"}`} href="/dashboard/settlement" />
          <StatTile label="Promised by today" value={fig(dueToday.length)} hint={dueToday.length ? `${formatTaka(dueToday.reduce((t, r) => t + Number(r.amount), 0))} promised, not paid yet` : "Nothing promised"} href="/dashboard/promises#confirmed" />
        </div>

        {owing && setup}

        {aiOn && <AiCallsToday first={aiCalls} station={stationState()} today={todayISO} />}

        <Card id="needs-action" className="mt-5 overflow-hidden" title="Needs action" chip={mine.length ? undefined : aiCalls.length ? undefined : <Chip tone="ok">All clear</Chip>}>
          {mine.length === 0 ? <Empty>{aiCalls.length ? "Nothing else is waiting for you." : "Nothing is waiting for you."}</Empty> : (
            <ul className={`-mx-4 -my-3 grid grid-cols-1 gap-px bg-hairline ${mine.length > 1 ? "lg:grid-cols-2" : ""}`}>
              {mine.map((a, k) => (
                <li key={a.key} className={`bg-surface ${mine.length > 1 && mine.length % 2 === 1 && k === mine.length - 1 ? "lg:col-span-2" : ""}`}>
                  <a href={a.href} className={`flex min-h-12 items-center justify-between gap-3 px-4 py-2 text-sm ${rowLink}`}>
                    <span className="min-w-0">{a.text}</span>
                    <span className="flex shrink-0 items-center gap-3">{a.amount ? <span className="font-mono tabular-nums">{formatTaka(a.amount)}</span> : null}<span aria-hidden className="text-vault-gold">→</span></span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {(attention.length > 0 || optedOutOverdue > 0 || dueCommitments.rows.length > 0) && <div className="mt-5 grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-2">
          <Card id="to-contact" className="overflow-hidden" title="Retailers to contact" actions={<a href="/dashboard/queue" className={cardLink}>Full list →</a>}
            footer={optedOutOverdue > 0 ? <>{optedOutOverdue} overdue retailer{optedOutOverdue === 1 ? " has" : "s have"} asked not to be contacted — <a className="font-semibold text-vault-gold" href="/dashboard/retailers?show=nocontact">see them</a></> : undefined}>
            {attention.length === 0 ? <Empty>No overdue retailers to contact.</Empty> : (
              <div className="-mx-4 -my-3">
                <table className={tableCls}>
                  <thead><tr><th scope="col" className={thCls + " pl-4"}>Retailer</th><th scope="col" className={thCls + " hidden text-right sm:table-cell"}>Late bills</th><th scope="col" className={thCls + " pr-4 text-right"}>Overdue</th></tr></thead>
                  <tbody>
                    {attention.map(([id, p]) => {
                      const c = contact.get(id);
                      return (
                        <tr key={id} className={row}>
                          <td className="px-3 py-1 pl-4">
                            <a href={`/dashboard/shops/${id}`} className={nameLink}><span className="max-sm:hidden"><Avatar size="sm" name={nameOf.get(id) ?? `Retailer ${id}`} /></span>{nameOf.get(id) ?? `Retailer ${id}`}
                              {c?.phoneState === "invalid" && <Chip tone="warn">Invalid phone</Chip>}
                              {p.disputed > 0 && <Chip tone="stop">Dispute — bill paused</Chip>}
                            </a>
                          </td>
                          <td className={`hidden px-3 sm:table-cell ${moneyCls} text-vault-muted`}>{p.overdue_invoices}</td>
                          <td className={`whitespace-nowrap px-3 pr-4 ${moneyCls}`}>{formatTaka(p.overdue)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card id="due" className="overflow-hidden" title="Promised this week" actions={<a href="/dashboard/promises#confirmed" className={cardLink}>All promises →</a>}>
            {dueCommitments.rows.length === 0 ? <Empty>Nobody has promised money for the next 7 days.</Empty> : (
              <div className="-mx-4 -my-3">
                <table className={tableCls}>
                  <thead><tr><th scope="col" className={thCls + " pl-4"}>Retailer</th><th scope="col" className={thCls + " hidden sm:table-cell"}>Invoice</th><th scope="col" className={thCls}>Date</th><th scope="col" className={thCls + " pr-4 text-right"}>Amount</th></tr></thead>
                  <tbody>
                    {dueCommitments.rows.map((r) => (
                      <tr key={r.id} className={row}>
                        <td className="px-3 py-1 pl-4"><a className={nameLink} href={`/dashboard/shops/${r.shop_id}`}><span className="max-sm:hidden"><Avatar size="sm" name={String(r.name)} /></span>{r.name}</a></td>
                        <td className="hidden whitespace-nowrap px-3 text-vault-muted sm:table-cell">{r.number}</td>
                        <td className="whitespace-nowrap px-3">{String(r.d) < todayISO ? <Chip tone="stop">Missed {formatDateBD(String(r.d))}</Chip> : String(r.d) === todayISO ? <Chip tone="warn">Due today</Chip> : formatDateBD(String(r.d))}</td>
                        <td className={`whitespace-nowrap px-3 pr-4 ${moneyCls}`}>{formatTaka(Number(r.amount))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>}

        {/* The full breakdown is one tap away; the figures above answer the daily question. */}
        <details id="money-position" className="group mt-5 scroll-mt-4">
        <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-sm font-semibold text-vault-gold hover:text-vault-goldsoft [&::-webkit-details-marker]:hidden">Money position: what can be collected now<span aria-hidden="true" className="transition-transform group-open:rotate-90">›</span></summary>
        <Card className="mt-1 overflow-hidden" footer="Owed = can be collected + disputed + on hold. Reported cash, commitments and proposals are not money and are never added.">
          <div className="-mx-4 -my-3 grid divide-y divide-hairline xl:grid-cols-[4fr_3fr] xl:divide-x xl:divide-y-0">
            <dl className="grid px-4 py-3 md:grid-cols-4 md:gap-4">
              {figure("/dashboard/retailers", "Can be collected", m.collectible)}
              {figure("/dashboard/disputes", "Disputed", m.disputed, "+")}
              {figure("/dashboard/retailers?show=hold", "On hold for review", m.on_hold, "+")}
              {figure(null, "Owed by retailers", m.owed, "=")}
            </dl>
            <dl className="grid px-4 py-3 md:grid-cols-4 md:gap-4 xl:flex xl:justify-between">
              {figure("/dashboard/settlement#verify", "Reported, not verified", m.reported)}
              {figure("/dashboard/promises#confirmed", "Confirmed commitments", m.committed)}
              {figure("/dashboard/promises#proposals", "Proposals awaiting retailers", m.proposed)}
            </dl>
          </div>
        </Card>
        </details>
      </Page>
    </>
  );
}
