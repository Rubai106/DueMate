import { getWorkspace } from "@/lib/db";
import { trialDaysLeft, workspaceStatus } from "@/lib/workspace";
import OnboardingChecklist from "./OnboardingChecklist";
import { dhakaTodayISO } from "@/lib/dates";
import { dashboardSession } from "./tenant";
import { onboardingProgress } from "@/lib/intelligence-db";
import { moneyByShop, totalPosition, verifiedReceived } from "@/lib/money";
import { todayActions } from "@/lib/today";
import { TopBar } from "./ui";
import { formatTaka } from "@/lib/format";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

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

  type Row = { label: string; value: number; note: string; href: string; level?: 0 | 1 | 2; muted?: boolean };
  const position: Row[] = [
    { label: "Owed by retailers", value: m.owed, href: "/dashboard/retailers", level: 0,
      note: `Unpaid invoice amounts after verified payments and approved credit notes · ${shopsOwing} retailer${shopsOwing === 1 ? "" : "s"}` },
    { label: "Can be collected", value: m.collectible, href: "/dashboard/retailers", level: 1,
      note: "Open bills with no dispute or review hold — the only money anyone may ask for" },
    { label: "Overdue", value: m.overdue, href: "/dashboard/queue", level: 2,
      note: `Part of the above past its due date · ${m.overdue_invoices} invoice${m.overdue_invoices === 1 ? "" : "s"}` },
    { label: "Disputed", value: m.disputed, href: "/dashboard/disputes", level: 1,
      note: "Amounts the retailer disputes — not asked for until a person decides" },
    { label: "On hold for review", value: m.on_hold, href: "/dashboard/retailers?show=hold", level: 1,
      note: "Rest of partly disputed bills, help requests and records under review" },
  ];
  const notMoney: Row[] = [
    { label: `Verified in ${monthLabel}`, value: received.amount, href: "/dashboard/settlement",
      note: `${received.count} payment${received.count === 1 ? "" : "s"} the owner confirmed and matched to invoices` },
    { label: "Reported, not verified", value: m.reported, href: "/dashboard/settlement#verify", muted: true,
      note: "Cash staff or SRs say they received. Not counted until the owner verifies it" },
    { label: "Confirmed commitments", value: m.committed, href: "/dashboard/promises#confirmed", muted: true,
      note: "Agreed dates (retailer link, or staff-attested in person). A commitment is not a payment" },
    { label: "Proposals awaiting retailers", value: m.proposed, href: "/dashboard/promises#proposals", muted: true,
      note: `${m.proposals} proposal${m.proposals === 1 ? "" : "s"} recorded by staff that retailers have not yet confirmed` },
  ];

  const Figure = ({ r }: { r: Row }) => (
    <li className="grid grid-cols-[1fr_auto] items-baseline gap-x-4 border-b border-hairline py-2.5 last:border-b-0">
      <a href={r.href} className={`group min-w-0 ${r.level === 2 ? "pl-8" : r.level === 1 ? "pl-4" : ""}`}>
        <span className={`font-semibold group-hover:text-vault-gold ${r.level === 0 ? "text-[1.02rem]" : "text-sm"} ${r.muted ? "text-vault-ink/80" : "text-vault-ink"}`}>{r.label}</span>
        <span className="mt-0.5 block text-xs leading-snug text-vault-muted">{r.note}</span>
      </a>
      <span className={`whitespace-nowrap text-right font-mono tabular-nums ${r.level === 0 ? "text-[1.15rem] font-semibold" : "text-[0.95rem]"} ${r.muted ? "text-vault-ink/70" : "text-vault-ink"}`}>
        {formatTaka(r.value)}
      </span>
    </li>
  );

  return (
    <>
      <TopBar section="overview" />
      <div className="mx-auto max-w-[1100px] px-5 pb-24 pt-5 min-[901px]:px-7">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-[-0.01em]">Today</h1>
            <p className="text-sm text-vault-muted">{dayLabel}{statusLine && ` · ${statusLine}`}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a href="/dashboard/queue" className="inline-flex min-h-11 items-center rounded-md bg-vault-gold px-4 text-sm font-semibold text-white hover:bg-vault-goldsoft">Start follow-up</a>
            <a href="/dashboard/add-records" className="inline-flex min-h-11 items-center rounded-md border border-hairline px-4 text-sm font-semibold hover:border-vault-gold">Add retailers or invoices</a>
          </div>
        </div>

        {showChecklist && workspace && (
          <div className="mt-5">
            <OnboardingChecklist businessName={workspace.name} statusLine="Set up DueMate in four steps." items={checklist} canDismiss />
          </div>
        )}

        <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <section aria-labelledby="needs-action" className="order-1 lg:order-2">
            <h2 id="needs-action" className="text-base font-semibold">Needs action</h2>
            {mine.length === 0 ? (
              <p className="mt-2 rounded-md border border-hairline bg-vault-panel px-4 py-3 text-sm text-vault-muted">
                Nothing is waiting for you. {m.overdue > 0 ? <>Work through <a className="font-semibold text-vault-gold " href="/dashboard/queue">Follow-up</a> in order.</> : null}
              </p>
            ) : (
              <ul className="mt-2 divide-y divide-hairline rounded-md border border-hairline bg-vault-panel">
                {mine.map((a) => (
                  <li key={a.key}>
                    <a href={a.href} className="flex min-h-11 items-center justify-between gap-3 px-4 py-2.5 text-sm hover:bg-vault-navy3">
                      <span>{a.text}{a.amount ? <span className="text-vault-muted"> · {formatTaka(a.amount)}</span> : null}</span>
                      <span aria-hidden className="text-vault-gold">→</span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="money-position" className="order-2 lg:order-1">
            <h2 id="money-position" className="text-base font-semibold">Money position</h2>
            <ul className="mt-2 rounded-md border border-hairline bg-vault-panel px-4">
              {position.map((r) => <Figure key={r.label} r={r} />)}
            </ul>
            <h3 className="mt-5 text-sm font-semibold text-vault-muted">Payments and agreements</h3>
            <ul className="mt-2 rounded-md border border-hairline bg-vault-panel px-4">
              {notMoney.map((r) => <Figure key={r.label} r={r} />)}
            </ul>
            <p className="mt-2 text-xs text-vault-muted">
              Owed = can be collected + disputed + on hold. Reported cash, commitments and proposals are never added to these totals.
            </p>
          </section>
        </div>
      </div>
    </>
  );
}
