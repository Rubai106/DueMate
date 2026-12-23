import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { TopBar } from "../../ui";
import { dashboardSession } from "../../tenant";
import { shopProfile, shopRecords } from "@/lib/shop-profile";
import { listDistributorCommitments } from "@/lib/commitments";
import { listUsers, originalDueDates } from "@/lib/db";
import { moneyByShop, EMPTY_POSITION } from "@/lib/money";
import { outcomeLabel } from "@/lib/follow-up";
import { dhakaTodayISO, formatDateBD, dhakaDateOf } from "@/lib/dates";
import { isUsableBDPhone } from "@/lib/phones";
import { formatTaka } from "@/lib/format";
import { consentKind } from "@/lib/consent";
import { decisionTextWithoutOutcome, statusLabel } from "@/lib/dispute-labels";
import OurCommitments from "../../../OurCommitments";
import RetailerContact from "../../../RetailerContact";
import RetailerLinkPanel from "../../../RetailerLinkPanel";
import { contactStatusForShops } from "@/lib/contact-status";
import { Avatar, ActionLink, Card, Chip, Disclosure, Facts, Notice, Page, PageHeader, SectionLabel, StatTile, WithRail, moneyCls, secondaryBtn, tableCls, tdCls, thCls, type Tone } from "../../kit";
import { windowLabel } from "@/lib/contact-window";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// v0.28.0 — identity and restrictions, position, then only the groups that
// hold something: an empty Payments or Disputes is one quiet line, not a card.
// Every record list is one line per row; the anchors are unchanged.
// v0.26.0 — redesigned: status and restrictions first (chips + one
// notice per restriction), four money tiles, then cards for invoices,
// agreements, payments (verified / reported / bKash in flight /
// unallocated cash), disputes and activity. Contact actions are
// disabled — with the reason — when the retailer opted out, the number
// is invalid, or it is outside contact hours; the server refuses the
// same actions (lib/contact-status.ts, lib/follow-up.ts, the link route).
// v0.25.0 — the retailer profile: everything about one retailer in one
// place. Money uses the same definitions as Today (lib/money.ts); every
// record says how certain it is (verified, reported, proposed, confirmed,
// disputed). Staff of this workspace only.
const STATE_LABEL: Record<string, string> = {
  verified: "Verified", reported: "Reported — not verified", disputed: "Disputed", agreed: "Confirmed by the retailer",
  proposed: "Proposed — not confirmed", ours: "Our commitment", info: "Record", unknown: "Unknown",
};
const STATE_CLS: Record<string, string> = {
  verified: "border-accent", reported: "border-[#d9a92b]", disputed: "border-[#c4453a]", agreed: "border-[#2f6fa3]",
  proposed: "border-dashed border-[#2f6fa3]", ours: "border-[#7b5ea7]", info: "border-hairline", unknown: "border-hairline",
};
const PAY_STATE: Record<string, [string, string]> = {
  verified: ["Verified", "text-accent"], reported: ["Reported — not verified", "text-[#7a5500]"],
  rejected: ["Rejected — not received", "text-vault-muted line-through"], reversed: ["Reversed", "text-vault-muted line-through"],
};
const PREF: Record<string, string> = { phone: "Phone call", in_person: "In person / SR visit", retailer_link: "Bill link", whatsapp: "WhatsApp message" };
const PROPOSAL_STATE: Record<string, string> = {
  awaiting_retailer: "Waiting for the retailer", confirmed: "Confirmed by the retailer", declined: "Declined by the retailer",
  withdrawn: "Withdrawn by staff", superseded: "Replaced by newer terms", expired: "Expired — no answer",
};
const PROMISE_STATE: Record<string, string> = { LOCKED: "Confirmed — due", KEPT: "Kept — paid", BROKEN: "Missed", EXPIRED: "Missed", CANCELLED: "Cancelled" };
const DISPUTE_OUTCOME: Record<string, string> = { upheld: "Retailer was right", partly_upheld: "Partly right", not_upheld: "Bill stands", withdrawn: "Withdrawn" };
// Dates inside a stored record line read like every other date on the page.
const readable = (t: string) => t.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => formatDateBD(d));
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "short", year: "numeric" });
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });


export default async function ShopProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { distributorId, role } = await dashboardSession();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id <= 0) notFound();
  const p = await shopProfile(distributorId, id, role);
  if (!p) notFound();
  const todayISO = dhakaTodayISO();
  const [ours, users, rec, money, origDue, contactMap] = await Promise.all([
    listDistributorCommitments(distributorId, { shopId: id }), listUsers(distributorId), shopRecords(distributorId, id), moneyByShop(distributorId, todayISO, [id]),
    originalDueDates(distributorId), contactStatusForShops(distributorId, [id]),
  ]);
  const m = money.get(id) ?? EMPTY_POSITION;
  const contact = contactMap.get(id)!;
  const usable = isUsableBDPhone(p.shop.phone);
  // Consent labelled by its actual source: a staff toggle is never
  // "allowed by the retailer" and does not authorise calls.
  const c = p.shop.contact;
  const kind = consentKind(c.channel ? { calls_allowed: c.allowed ? 1 : 0, channel: c.channel, scope: c.scope ?? undefined,
    consent_version: c.consent_version, consent_granted_at: c.consent_granted_at, withdrawn_at: c.withdrawn_at } : null);
  // An opt-out a staff switch overwrote before v0.28.0 is still the
  // retailer's own; the contact status decides, not the last row's channel.
  const retailerWithdrew = contact.optedOut && /^(retailer|staff-toggle|contact-change)/.test(c.channel ?? "");
  const permission = retailerWithdrew ? "withdrawn" : ["retailer", "attested", "demo"].includes(kind) ? "allowed" : "none";
  const callsLabel = kind === "retailer" ? "Allowed by the retailer"
    : kind === "attested" ? "Allowed — recorded by staff"
    : kind === "demo" ? "Sample data — practice only"
    : retailerWithdrew ? "Retailer asked not to be contacted"
    : c.channel === "contact-change" ? "Not given for the new number"
    : c.withdrawn ? "Switched off by staff"
    : c.allowed ? "Staff switch only — calls blocked"
    : "Not given yet";
  const urgent = p.invoices.filter((i) => i.status === "OPEN" && i.remaining > 0).sort((a, b) => b.days_overdue - a.days_overdue || b.remaining - a.remaining)[0];
  const hoursBlock = contact.blocks.find((b) => b.key === "outside_hours");
  // One reason per action, the most important first.
  const reachBlocked = contact.optedOut ? "The retailer asked not to be contacted." : hoursBlock ? hoursBlock.detail : null;
  const followBlocked = !urgent ? "No unpaid bill to follow up." : reachBlocked;
  const pendingBkash = rec.bkashAttempts.filter((a) => a.state === "pending");
  const staleBkash = rec.bkashAttempts.filter((a) => a.state === "stale");
  const unallocatedTotal = rec.unallocated.reduce((t, u) => t + u.unallocated, 0);
  const pendingBkashTotal = pendingBkash.reduce((t, a) => t + a.amount, 0);
  const openDisputes = rec.disputes.filter((d) => d.status === "OPEN");
  // Next steps that ask someone to contact the retailer are dropped when contact is not allowed.
  const next = p.next.filter((n) => contact.canReach || !n.href.startsWith("/dashboard/follow-up/"));
  // Only what no notice, figure or fact on this page already says.
  const chips: [Tone, string][] = [];
  if (openDisputes.length) chips.push(["stop", `${openDisputes.length} open dispute${openDisputes.length === 1 ? "" : "s"}`]);
  if (pendingBkash.length) chips.push(["info", "bKash payment in progress"]);
  if (m.owed === 0 && p.invoices.length > 0) chips.push(["ok", "Nothing owed"]);
  const hasPayments = rec.payments.length + rec.bkashAttempts.length + rec.unallocated.length > 0;
  const PAY_TONE: Record<string, Tone> = { verified: "ok", reported: "warn", rejected: "muted", reversed: "muted" };
  const BK: Record<string, [Tone, string]> = {
    pending: ["info", "Pending — not paid yet"], stale: ["muted", "Pending, but the bill is already settled — check"],
    abandoned: ["muted", "Started, not completed"], failed: ["stop", "Failed or cancelled"], confirmed: ["ok", "Confirmed by bKash"],
  };
  const invoiceStatus = (i: (typeof p.invoices)[number]) => i.status === "DISPUTED" ? <Chip tone="stop">Disputed{i.disputed_amount ? ` ${formatTaka(i.disputed_amount)}` : ""}</Chip>
    : i.status === "SETTLED" ? <Chip tone="ok">Paid</Chip>
    : i.status !== "OPEN" ? <Chip tone="warn">{statusLabel(i.status)}</Chip>
    : i.remaining > 0 && i.days_overdue > 0 ? <Chip tone="warn">{i.days_overdue} day{i.days_overdue === 1 ? "" : "s"} late</Chip> : <Chip>Open</Chip>;
  const moved = (i: (typeof p.invoices)[number]) => origDue.get(i.id) && origDue.get(i.id) !== i.due_date.slice(0, 10)
    ? <span className="block text-xs text-vault-muted">moved from {formatDateBD(origDue.get(i.id)!)} because the delivery was late</span> : null;
  const evidence = (n: string) => `/dashboard/evidence?invoice=${encodeURIComponent(n)}`;
  const jumps: [string, string, number | null][] = [["invoices", "Invoices", p.invoices.length], ["payments", "Payments", rec.payments.length + rec.bkashAttempts.length + rec.unallocated.length],
    ["agreements", "Promises", rec.proposals.length + rec.commitments.length + ours.length], ["disputes", "Disputes", rec.disputes.length], ["follow-ups", "Activity", rec.followUps.length], ["contact", "Contact", null]];
  return (
    <>
      <TopBar section="retailers" hideTitle />
      <Page>
        <nav aria-label="Breadcrumb" className="mb-1 text-sm"><a className="inline-flex min-h-8 items-center font-medium text-vault-gold hover:text-vault-goldsoft" href="/dashboard/retailers">← Retailers</a></nav>

        <PageHeader title={<span className="flex items-center gap-3"><Avatar size="lg" name={p.shop.name} /><span className="min-w-0 [overflow-wrap:anywhere]">{p.shop.name}</span></span>}
          sub={<span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {usable ? <span className="font-mono text-vault-ink">{p.shop.phone}</span> : p.shop.phone ? <span className="font-mono text-[#8e2318]">“{p.shop.phone}”</span> : <span>No phone</span>}
            <span aria-hidden className="hidden sm:inline">·</span><span>Call permission: {callsLabel}</span>
            {p.shop.route && <><span aria-hidden className="hidden sm:inline">·</span><span>{p.shop.route}{p.shop.sr ? ` (SR ${p.shop.sr})` : ""}</span></>}
            {chips.map(([t, l]) => <Chip key={l} tone={t}>{l}</Chip>)}
          </span>}
          actions={<>
            <ActionLink primary href={urgent ? `/dashboard/follow-up/${urgent.id}` : "#"} blocked={followBlocked}>Follow up</ActionLink>
            <a className={secondaryBtn} href={`/dashboard/settlement?shopId=${p.shop.id}${urgent ? `&invoiceId=${urgent.id}` : ""}#record`}>Record cash</a>
            <a className={secondaryBtn} href={`/dashboard/add-records?shopId=${p.shop.id}`}>Add invoice</a>
            <a className={secondaryBtn} href={`/statement/${p.shop.id}`}>Statement</a>
            <ActionLink href={urgent ? `/dashboard/follow-up/${urgent.id}?mode=visit` : "#"} blocked={followBlocked}>Record a visit</ActionLink>
          </>} />

        <div className="mt-4 grid gap-2 empty:hidden">
          {contact.optedOut && (
            <Notice tone="stop" action={urgent ? <a className="inline-flex min-h-8 items-center text-sm font-semibold" href={`/dashboard/follow-up/${urgent.id}?mode=inbound`}>They contacted us →</a> : undefined}>
              <b>Asked not to be contacted</b>{contact.optedOutAt ? ` on ${formatDateBD(dhakaDateOf(contact.optedOutAt))}` : ""}. Calls, visits and bill links are blocked.
            </Notice>
          )}
          {contact.phoneState === "invalid" && (
            <Notice tone="warn" action={<a className="inline-flex min-h-8 items-center text-sm font-semibold" href="#contact">Correct the number →</a>}>
              <b>Invalid phone number</b> “{p.shop.phone}”. Calls and WhatsApp are blocked until it is corrected.
            </Notice>
          )}
          {hoursBlock && !contact.optedOut && <Notice tone="info">{hoursBlock.detail}</Notice>}
          {staleBkash.length > 0 && (
            <Notice tone="warn" action={<a className="inline-flex min-h-8 items-center text-sm font-semibold" href="/dashboard/settlement#bkash">Check on Payments →</a>}>
              {staleBkash.length} bKash attempt{staleBkash.length === 1 ? " is" : "s are"} still marked pending on a bill that is already settled. Nothing to collect — the owner checks it.
            </Notice>
          )}
        </div>

        {next.length > 0 && (
          <section aria-labelledby="next-h" className="mt-5 rounded-2xl bg-accent-deep px-5 py-4 text-white">
            <h2 id="next-h" className="text-[0.92rem] font-medium text-accent-sun">Next step</h2>
            <ul className="mt-0.5 grid min-w-0">{next.map((n) => <li key={n.text}><a className="inline-flex min-h-11 items-center gap-2 text-[1.08rem] font-semibold hover:text-accent-sun focus-visible:outline-accent-sun" href={n.href}>{n.text} <span aria-hidden="true">→</span></a></li>)}</ul>
          </section>
        )}

        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          <StatTile label="Owed" value={formatTaka(m.owed)} hint={`${m.open_invoices} unpaid bill${m.open_invoices === 1 ? "" : "s"}`} />
          <StatTile label="Late" value={formatTaka(m.overdue)} tone={m.overdue > 0 ? "warn" : undefined} hint={m.disputed > 0 ? `${formatTaka(m.disputed)} disputed` : `${m.overdue_invoices} late bill${m.overdue_invoices === 1 ? "" : "s"}`} />
          {m.reported + pendingBkashTotal > 0 && <StatTile label="Waiting to be confirmed" value={formatTaka(m.reported + pendingBkashTotal)} tone="info"
            hint={[m.reported > 0 ? `${formatTaka(m.reported)} cash reported` : "", pendingBkashTotal > 0 ? `${formatTaka(pendingBkashTotal)} bKash in progress` : ""].filter(Boolean).join(" · ")} />}
          {unallocatedTotal > 0 && <StatTile label="Cash not on a bill yet" value={formatTaka(unallocatedTotal)} hint="Confirmed — choose the bill" href={rec.unallocated[0] ? `/dashboard/settlement?cash=${rec.unallocated[0].id}` : undefined} tone="warn" />}
        </div>

        {/* v0.27.0: jump links to the sections below (same page, same order). */}
        <nav aria-label="Sections" className="mt-4 flex gap-1 overflow-x-auto border-b border-hairline text-sm">
          {jumps.map(([id, label, n]) => (
            <a key={id} href={`#${id}`} className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-t px-2 sm:px-3 font-medium text-vault-muted hover:text-vault-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-vault-gold">{label}{n !== null && <span className="text-xs tabular-nums">{n}</span>}</a>
          ))}
        </nav>

        <WithRail className="mt-5" rail={<>
            <Card id="contact" title="Contact" chip={contact.optedOut ? <Chip tone="stop">Do not contact</Chip> : contact.phoneState === "invalid" ? <Chip tone="warn">Fix phone</Chip> : undefined}>
              <Facts rows={[
                ["Phone", usable ? <span className="font-mono">{p.shop.phone}</span> : p.shop.phone ? <span className="text-[#8e2318]">Invalid — “{p.shop.phone}”</span> : "None"],
                ["Call permission", <>{callsLabel}{c.granted_by && kind === "attested" ? ` (${c.granted_by})` : ""}</>],
                ["Contact hours", windowLabel(contact.window)],
                ["Prefers", <>{p.shop.preferred_contact ? PREF[p.shop.preferred_contact] : "Not recorded"}{p.shop.contact_note ? ` — ${p.shop.contact_note}` : ""}</>],
                ["Retailer’s weekly limit", role === "admin" ? (p.shop.weekly_cap ? formatTaka(p.shop.weekly_cap) : "Not set") : "Owner only"],
                ["Credit limit", p.shop.credit_limit === null ? "Not set" : formatTaka(p.shop.credit_limit)],
                ["Added", day(p.shop.created_at)],
              ]} />
              <RetailerContact shopId={p.shop.id} name={p.shop.name} phone={p.shop.phone} preferred={p.shop.preferred_contact} note={p.shop.contact_note} role={role} permission={permission} />
            </Card>
            <Card title="Bill link" className="self-start" chip={reachBlocked ? <Chip tone={contact.optedOut ? "stop" : "muted"}>{contact.optedOut ? "Blocked" : "Not now"}</Chip> : undefined}>
              {reachBlocked ? (
                <p className="text-sm text-vault-muted">{reachBlocked} The link cannot be made or sent{contact.optedOut ? "" : " until contact hours open"}.</p>
              ) : (
                <>
                  <p className="text-sm text-vault-muted">Private, one use, 24 hours. The retailer sees their bills and answers proposals.</p>
                  <RetailerLinkPanel shops={[{ id: p.shop.id, name: p.shop.name, phone: p.shop.phone }]} />
                </>
              )}
            </Card>
          </>}>
          <Card id="invoices" title="Invoices" className="overflow-hidden" chip={<Chip tone={m.open_invoices ? "warn" : "ok"}>{m.open_invoices} unpaid</Chip>}>
            {p.invoices.length === 0 ? <p className="text-sm text-vault-muted">No invoices yet.</p> : (
              <div className="-mx-4 -my-3">
                <ul className="divide-y divide-hairline text-sm sm:hidden">
                  {p.invoices.map((i) => (
                    <li key={i.id} className="grid gap-1 px-4 py-2.5">
                      <span className="flex items-center justify-between gap-3"><a className="inline-flex min-h-8 min-w-0 items-center font-semibold [overflow-wrap:anywhere] hover:text-vault-goldsoft" href={evidence(i.number)}>{i.number}</a><span className={`shrink-0 font-semibold ${moneyCls}`}>{formatTaka(i.remaining)}</span></span>
                      <span className="flex flex-wrap items-center justify-between gap-2 text-xs text-vault-muted"><span>Due {formatDateBD(i.due_date)}{i.remaining !== i.amount && <> · bill {formatTaka(i.amount)}</>}{moved(i)}</span>{invoiceStatus(i)}</span>
                    </li>))}
                </ul>
                <table className={`${tableCls} hidden sm:table`}>
                  <thead><tr>
                    <th scope="col" className={`${thCls} pl-4`}>Invoice</th><th scope="col" className={thCls}>Due</th><th scope="col" className={thCls}>Status</th>
                    <th scope="col" className={`${thCls} text-right`}>Amount</th><th scope="col" className={`${thCls} text-right`}>Paid + credited</th>
                    <th scope="col" className={`${thCls} pr-4 text-right`}>Remaining</th></tr></thead>
                  <tbody>{p.invoices.map((i) => (
                    <tr key={i.id} className="[&:last-child>td]:border-b-0 hover:bg-[#f7f9f8] [&>td]:align-middle">
                      <td className={`${tdCls} whitespace-nowrap pl-4`}><a className="inline-flex min-h-6 items-center font-medium text-vault-gold hover:text-vault-goldsoft" href={evidence(i.number)}>{i.number}</a></td>
                      <td className={tdCls}><span className="whitespace-nowrap">{formatDateBD(i.due_date)}</span>{moved(i)}</td>
                      <td className={tdCls}>{invoiceStatus(i)}</td>
                      <td className={`${tdCls} whitespace-nowrap ${moneyCls}`}>{formatTaka(i.amount)}</td>
                      <td className={`${tdCls} whitespace-nowrap ${moneyCls}`}>{formatTaka(i.allocated + i.credited)}</td>
                      <td className={`${tdCls} whitespace-nowrap pr-4 font-semibold ${moneyCls}`}>{formatTaka(i.remaining)}</td>
                    </tr>))}</tbody>
                </table>
              </div>
            )}
          </Card>

          {hasPayments && (
            <Card id="payments" title="Payments" chip={pendingBkash.length ? <Chip tone="info">{pendingBkash.length} bKash pending</Chip> : undefined}>
              <div className="grid gap-5">
                {rec.bkashAttempts.length > 0 && (
                  <Group title="bKash payments started by the retailer" note="Started is not paid: only “Confirmed by bKash” changes the balance.">
                    {rec.bkashAttempts.slice(0, 10).map((a) => (
                      <Line key={a.id} amount={a.amount} what={<>{a.invoice}{a.environment === "sandbox" ? " · sandbox test" : ""}</>} date={when(a.at)}
                        end={<Chip tone={BK[a.state]?.[0] ?? "muted"}>{BK[a.state]?.[1] ?? a.state}{a.reconciling ? " · in reconciliation" : ""}</Chip>} />))}
                  </Group>
                )}
                {rec.unallocated.length > 0 && (
                  <Group title="Confirmed cash not yet on a bill">
                    {rec.unallocated.map((u) => (
                      <li key={u.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-1.5">
                        <span><b className="font-mono">{formatTaka(u.unallocated)}</b> unallocated{u.unallocated !== u.amount ? ` of ${formatTaka(u.amount)} received` : ""} <span className="text-vault-muted">· {formatDateBD(u.paidAt)}</span></span>
                        <a className="inline-flex min-h-9 items-center text-sm font-semibold text-vault-gold hover:text-vault-goldsoft" href={`/dashboard/settlement?cash=${u.id}`}>Assign to bills →</a>
                      </li>))}
                  </Group>
                )}
                {rec.payments.length > 0 && (
                  <Group title="Recorded payments">
                    {rec.payments.slice(0, 20).map((x) => (
                      <Line key={x.id} amount={x.amount} struck={x.state === "rejected" || x.state === "reversed"} date={when(x.at)} end={<Chip tone={PAY_TONE[x.state]}>{PAY_STATE[x.state][0]}</Chip>}
                        what={<>{x.source === "CASH" ? "Cash" : x.source === "BKASH" ? "bKash" : x.source.toLowerCase()}{x.invoice ? ` · ${x.invoice}` : " · no bill named"}</>} />))}
                  </Group>
                )}
              </div>
            </Card>
          )}

          <Card id="agreements" title="Promises to pay">
            <div className="grid gap-5">
              {rec.proposals.length + rec.commitments.length === 0 && <p className="text-sm text-vault-muted">No promise to pay yet.</p>}
              {rec.proposals.length > 0 && (
                <Group title="Waiting for the shop’s yes">
                  {rec.proposals.slice(0, 10).map((x) => (
                    <Line key={x.id} amount={x.amount} what={<>by {formatDateBD(x.date)} · {x.invoice}</>} date={`${x.by}, ${x.channel.replace("_", " ")}`}
                      end={<Chip tone={x.status === "awaiting_retailer" ? "info" : x.status === "confirmed" ? "ok" : "muted"}>{PROPOSAL_STATE[x.status] ?? x.status}{x.decidedVia === "retailer-in-person" ? " (in person)" : x.decidedVia === "retailer-link" ? " (their link)" : ""}</Chip>} />))}
                </Group>
              )}
              {rec.commitments.length > 0 && (
                <Group title="Agreed dates">
                  {rec.commitments.slice(0, 10).map((x) => (
                    <Line key={x.id} amount={x.amount} what={<>by {formatDateBD(x.date)}</>} date={x.invoice}
                      end={<Chip tone={x.status === "LOCKED" && x.date < todayISO ? "warn" : x.status === "KEPT" ? "ok" : x.status === "BROKEN" ? "stop" : x.status === "REVIEW" ? "info" : "muted"}>
                        {x.status === "LOCKED" && x.date < todayISO ? "Date passed — not paid" : x.status === "REVIEW" ? "Under review after a later decision" : PROMISE_STATE[x.status] ?? x.status}</Chip>} />))}
                </Group>
              )}
              <OurCommitments shopId={p.shop.id} rows={ours.map((c) => ({ ...c, created_at: String(c.created_at), closed_at: c.closed_at ? String(c.closed_at) : null }))}
                invoices={p.invoices.filter((i) => i.remaining > 0).map((i) => ({ id: i.id, number: i.number }))}
                users={users.filter((u) => u.active === 1 && u.role !== "sr").map((u) => ({ id: u.id, username: u.username }))} />
            </div>
          </Card>

          {rec.disputes.length > 0 && (
            <Card id="disputes" title="Disputes" chip={openDisputes.length ? <Chip tone="stop">{openDisputes.length} open</Chip> : undefined}
              actions={openDisputes.length ? <a className="text-sm font-semibold text-vault-gold hover:text-vault-goldsoft" href="/dashboard/disputes">Open cases →</a> : undefined}>
              <ul className="-my-1 divide-y divide-hairline text-sm">
                {rec.disputes.map((d) => (
                  <li key={d.id} className="py-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span><b className="font-semibold">{d.reference}</b> · {d.invoice} · {d.amount ? <><span className="font-mono">{formatTaka(d.amount)}</span> disputed when opened · {formatTaka(d.remaining)} still owed now</> : <>whole bill disputed · <span className="font-mono">{formatTaka(d.remaining)}</span> still owed now</>}{d.status === "OPEN" ? " · whole bill paused until decided" : ""}</span>
                      <Chip tone={d.status === "OPEN" ? "stop" : "muted"}>{d.status === "OPEN" ? "Open" : d.outcome ? DISPUTE_OUTCOME[d.outcome] ?? "Decided" : "Closed"}</Chip>
                    </div>
                    {d.reason && <p className="mt-0.5 max-w-3xl text-vault-muted">Retailer said: “{d.reason}”</p>}
                    {d.decision && <p className="mt-0.5 max-w-3xl">Decision{d.decidedAt ? ` (${formatDateBD(dhakaDateOf(d.decidedAt))})` : ""}: {decisionTextWithoutOutcome(d.decision)}</p>}
                  </li>))}
              </ul>
            </Card>
          )}

          {(!hasPayments || rec.disputes.length === 0) && (
            <div className="grid gap-x-8 rounded-xl border border-hairline bg-surface px-4 py-1 text-sm shadow-card sm:flex sm:flex-wrap">
              {!hasPayments && <section id="payments" aria-labelledby="payments-h" className="flex min-h-10 scroll-mt-4 items-center gap-2"><h2 id="payments-h" className="font-semibold">Payments</h2><span className="text-vault-muted">None recorded</span></section>}
              {rec.disputes.length === 0 && <section id="disputes" aria-labelledby="disputes-h" className="flex min-h-10 scroll-mt-4 items-center gap-2"><h2 id="disputes-h" className="font-semibold">Disputes</h2><span className="text-vault-muted">None</span></section>}
            </div>
          )}

          <Card id="follow-ups" title={<span id="activity">Activity</span>}>
            {rec.followUps.length === 0 ? <p className="text-sm text-vault-muted">No follow-up recorded yet.</p> : (
              <ul className="-mt-1 divide-y divide-hairline text-sm">
                {rec.followUps.slice(0, 10).map((x) => (
                  <li key={x.id} className="grid gap-x-4 gap-y-0.5 py-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                    <span><b className="font-semibold">{outcomeLabel(x.result)}</b> · {x.invoice} <span className="text-vault-muted">· {x.channel === "phone" ? (x.initiatedBy === "retailer" ? "they phoned us" : "phone call") : x.channel === "visit" ? "shop visit" : x.channel === "in_person" ? "at the office" : "recorded"} · {x.by}</span>{x.reviewOn ? ` · next ${formatDateBD(x.reviewOn)}` : ""}</span>
                    <span className="text-xs text-vault-muted sm:text-right sm:leading-5">{when(x.at)}</span>
                    {x.note && <p className="max-w-3xl text-vault-muted">{x.note}</p>}
                  </li>))}
              </ul>
            )}
            <div id="timeline" className="mt-1 scroll-mt-4">
              <Disclosure summary={`Full record (${p.timeline.length} ${p.timeline.length === 1 ? "entry" : "entries"})`}>
                <ol className="space-y-2 text-vault-ink">{p.timeline.map((t, k) => (
                  <li key={k} className={`border-l-4 pl-3 ${STATE_CLS[t.state] ?? "border-hairline"}`}>
                    <p><span className="font-semibold">{t.title}</span> <span className="text-xs text-vault-muted">· {t.kind === "consent" ? "Permission" : STATE_LABEL[t.state]} · {when(t.at)}</span></p>
                    <p className="text-vault-muted">{readable(t.detail)}</p>
                  </li>))}</ol>
              </Disclosure>
            </div>
          </Card>
        </WithRail>
      </Page>
    </>
  );
}

/** A labelled group of record lines inside a card — no box of its own. */
function Group({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <div>
      <SectionLabel>{title}</SectionLabel>
      {note && <p className="mt-0.5 text-xs text-vault-muted">{note}</p>}
      <ul className="mt-1 divide-y divide-hairline text-sm">{children}</ul>
    </div>
  );
}

/** One record: amount, what it is for, a date or source, and its state. The
 *  columns line up from sm; on phones the state stays beside the amount. */
function Line({ amount, what, date, end, struck }: { amount: number; what: ReactNode; date: ReactNode; end: ReactNode; struck?: boolean }) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 py-2 sm:grid-cols-[6.5rem_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,14rem)]">
      <b className={`whitespace-nowrap font-mono font-semibold tabular-nums ${struck ? "text-vault-muted line-through" : ""}`}>{formatTaka(amount)}</b>
      <span className="order-3 col-span-2 min-w-0 [overflow-wrap:anywhere] sm:order-none sm:col-span-1">{what}</span>
      <span className="order-4 col-span-2 text-xs text-vault-muted sm:order-none sm:col-span-1">{date}</span>
      <span className="min-w-0 justify-self-end">{end}</span>
    </li>
  );
}
