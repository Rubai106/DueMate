import { getWorkspace, getPool } from "@/lib/db";
import { trialDaysLeft, workspaceStatus } from "@/lib/workspace";
import OnboardingChecklist from "./OnboardingChecklist";
import { dhakaTodayISO, formatDateBD } from "@/lib/dates";
import { dashboardSession } from "./tenant";
import { onboardingProgress } from "@/lib/intelligence-db";
import { moneyByShop, totalPosition, verifiedReceived } from "@/lib/money";
import { todayActions } from "@/lib/today";
import { TopBar } from "./ui";
import { formatTaka } from "@/lib/format";
import { contactStatusForShops } from "@/lib/contact-status";
import { Card, Chip, Empty, Facts, PageHeader, StatTile, primaryBtn, secondaryBtn } from "./kit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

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
  const m = totalPosition(byShop.values());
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

  return (
    <>
      <TopBar section="overview" />
      <div className="mx-auto max-w-[1200px] px-5 pb-24 pt-5 min-[901px]:px-7">
        <PageHeader title="Today" sub={<>{dayLabel}{statusLine && ` · ${statusLine}`}</>}
          actions={<><a href="/dashboard/queue" className={primaryBtn}>Start follow-up</a><a href="/dashboard/add-records" className={secondaryBtn}>Add retailers or invoices</a></>} />

        {showChecklist && workspace && (
          <div className="mt-4">
            <OnboardingChecklist businessName={workspace.name} statusLine="Set up DueMate in four steps." items={checklist} canDismiss />
          </div>
        )}

        <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile label="Outstanding" value={formatTaka(m.owed)} hint={`${shopsOwing} retailer${shopsOwing === 1 ? "" : "s"} owe money`} href="/dashboard/retailers" icon="wallet" />
          <StatTile label="Overdue" value={formatTaka(m.overdue)} tone={m.overdue > 0 ? "warn" : undefined} hint={`${m.overdue_invoices} invoice${m.overdue_invoices === 1 ? "" : "s"} past due`} href="/dashboard/queue" icon="clock" />
          <StatTile label={`Verified in ${monthLabel}`} value={formatTaka(received.amount)} tone={received.amount > 0 ? "ok" : undefined} hint={`${received.count} verified payment${received.count === 1 ? "" : "s"}`} href="/dashboard/settlement" icon="check" />
          <StatTile label="Commitments due" value={dueToday.length} tone={dueToday.length ? "info" : undefined} hint={dueToday.length ? `${formatTaka(dueToday.reduce((t, r) => t + Number(r.amount), 0))} due today or earlier` : "None due today"} href="/dashboard/promises#confirmed" icon="calendar" />
        </div>

        <div className="mt-5 grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-2">
          <Card id="needs-action" title="Needs action" chip={mine.length ? <Chip tone="warn">{mine.reduce((t, a) => t + a.count, 0)}</Chip> : <Chip tone="ok">All clear</Chip>}>
            {mine.length === 0 ? <Empty>Nothing is waiting for you.</Empty> : (
              <ul className="-mx-4 -my-3 divide-y divide-hairline">
                {mine.map((a) => (
                  <li key={a.key}>
                    <a href={a.href} className="flex min-h-11 items-center justify-between gap-3 px-4 py-2.5 text-sm hover:bg-[#f7f9f8]">
                      <span aria-hidden="true" className="h-2 w-2 shrink-0 rotate-45 bg-[#d4a017]" />
                      <span className="min-w-0 flex-1">{a.text}{a.amount ? <span className="text-vault-muted"> · {formatTaka(a.amount)}</span> : null}</span>
                      <span aria-hidden className="text-vault-gold">→</span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card id="to-contact" title="Retailers to contact" actions={<a href="/dashboard/queue" className="text-sm font-semibold text-vault-gold hover:text-vault-goldsoft">Full list →</a>}
            footer={optedOutOverdue > 0 ? <>{optedOutOverdue} overdue retailer{optedOutOverdue === 1 ? " has" : "s have"} asked not to be contacted — <a className="font-semibold text-vault-gold" href="/dashboard/retailers?show=nocontact">see them</a></> : undefined}>
            {attention.length === 0 ? <Empty>No overdue retailers to contact.</Empty> : (
              <ul className="-mx-4 -my-3 divide-y divide-hairline">
                {attention.map(([id, p]) => {
                  const c = contact.get(id);
                  return (
                    <li key={id}>
                      <a href={`/dashboard/shops/${id}`} className="grid min-h-11 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-2 text-sm hover:bg-[#f7f9f8]">
                        <span className="min-w-0">
                          <span className="font-semibold">{nameOf.get(id) ?? `Retailer ${id}`}</span>
                          {c?.phoneState === "invalid" && <span className="ml-2"><Chip tone="warn">Invalid phone</Chip></span>}
                          {p.disputed > 0 && <span className="ml-2"><Chip tone="stop">Dispute — bill paused</Chip></span>}
                        </span>
                        <span className="text-right font-mono tabular-nums">{formatTaka(p.overdue)}<span className="block text-[11px] font-sans text-vault-muted">overdue</span></span>
                      </a>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card id="due" title="Commitments due this week" actions={<a href="/dashboard/promises#confirmed" className="text-sm font-semibold text-vault-gold hover:text-vault-goldsoft">All commitments →</a>}>
            {dueCommitments.rows.length === 0 ? <Empty>No confirmed commitment is due in the next 7 days.</Empty> : (
              <ul className="-mx-4 -my-3 divide-y divide-hairline">
                {dueCommitments.rows.map((r) => (
                  <li key={r.id} className="grid min-h-11 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-2 text-sm">
                    <span className="min-w-0"><a className="font-semibold hover:text-vault-goldsoft" href={`/dashboard/shops/${r.shop_id}`}>{r.name}</a> <span className="font-mono text-xs text-vault-muted">{r.number}</span></span>
                    <span className="text-right"><span className="font-mono tabular-nums">{formatTaka(Number(r.amount))}</span>
                      <span className="block"><Chip tone={String(r.d) < todayISO ? "stop" : String(r.d) === todayISO ? "warn" : "info"}>{String(r.d) < todayISO ? `Missed ${formatDateBD(String(r.d))}` : String(r.d) === todayISO ? "Due today" : formatDateBD(String(r.d))}</Chip></span></span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card id="money-position" title="Money position" footer="Owed = can be collected + disputed + on hold. Reported cash, commitments and proposals are not money and are never added.">
            <Facts rows={[
              [<a key="c" href="/dashboard/retailers" className="hover:text-vault-gold">Can be collected</a>, <span className="font-mono">{formatTaka(m.collectible)}</span>],
              [<a key="d" href="/dashboard/disputes" className="hover:text-vault-gold">Disputed</a>, <span className="font-mono">{formatTaka(m.disputed)}</span>],
              [<a key="h" href="/dashboard/retailers?show=hold" className="hover:text-vault-gold">On hold for review</a>, <span className="font-mono">{formatTaka(m.on_hold)}</span>],
              [<b key="o">Owed by retailers</b>, <b className="font-mono">{formatTaka(m.owed)}</b>],
              [<a key="r" href="/dashboard/settlement#verify" className="hover:text-vault-gold">Reported, not verified</a>, <span className="font-mono text-vault-muted">{formatTaka(m.reported)}</span>],
              [<a key="k" href="/dashboard/promises#confirmed" className="hover:text-vault-gold">Confirmed commitments</a>, <span className="font-mono text-vault-muted">{formatTaka(m.committed)}</span>],
              [<a key="p" href="/dashboard/promises#proposals" className="hover:text-vault-gold">Proposals awaiting retailers</a>, <span className="font-mono text-vault-muted">{formatTaka(m.proposed)}</span>],
            ]} />
          </Card>
        </div>
      </div>
    </>
  );
}
