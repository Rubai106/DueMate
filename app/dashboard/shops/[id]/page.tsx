import { notFound } from "next/navigation";
import { TopBar } from "../../ui";
import { dashboardSession } from "../../tenant";
import { shopProfile, shopRecords } from "@/lib/shop-profile";
import { listDistributorCommitments } from "@/lib/commitments";
import { listUsers, originalDueDates } from "@/lib/db";
import { moneyByShop, EMPTY_POSITION } from "@/lib/money";
import { outcomeLabel } from "@/lib/follow-up";
import { dhakaTodayISO, formatDateBD } from "@/lib/dates";
import { isUsableBDPhone } from "@/lib/phones";
import { formatTaka } from "@/lib/format";
import { consentKind } from "@/lib/consent";
import { decisionTextWithoutOutcome, statusLabel } from "@/lib/dispute-labels";
import OurCommitments from "../../../OurCommitments";
import RetailerContact from "../../../RetailerContact";
import RetailerLinkPanel from "../../../RetailerLinkPanel";
import { contactStatusForShops } from "@/lib/contact-status";
import { ActionLink, Card, Chip, Empty, Facts, Icon, Notice, StatTile, secondaryBtn, type Tone } from "../../kit";
import { windowLabel } from "@/lib/contact-window";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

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
  const retailerWithdrew = c.withdrawn && (c.channel ?? "").startsWith("retailer");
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
  const chips: [Tone, string][] = [];
  if (contact.optedOut) chips.push(["stop", "Do not contact"]);
  if (contact.phoneState === "invalid") chips.push(["warn", "Invalid phone"]);
  if (contact.phoneState === "missing") chips.push(["muted", "No phone"]);
  if (openDisputes.length) chips.push(["stop", `${openDisputes.length} open dispute${openDisputes.length === 1 ? "" : "s"}`]);
  if (pendingBkash.length) chips.push(["info", "bKash payment in progress"]);
  if (m.overdue > 0) chips.push(["warn", "Overdue"]);
  if (m.owed === 0 && p.invoices.length > 0) chips.push(["ok", "Nothing owed"]);
  const PAY_TONE: Record<string, Tone> = { verified: "ok", reported: "warn", rejected: "muted", reversed: "muted" };
  const BK: Record<string, [Tone, string]> = {
    pending: ["info", "Pending — not paid yet"], stale: ["muted", "Pending, but the bill is already settled — check"],
    abandoned: ["muted", "Started, not completed"], failed: ["stop", "Failed or cancelled"], confirmed: ["ok", "Confirmed by bKash"],
  };
  const th = "px-2 py-2 font-medium sm:px-3";
  return (
    <>
      <TopBar section="retailers" hideTitle />
      <div className="mx-auto max-w-[1200px] px-5 pb-24 pt-4 min-[901px]:px-7">
        <nav aria-label="Breadcrumb" className="text-sm text-vault-muted"><a className="text-vault-gold hover:text-vault-goldsoft" href="/dashboard/retailers">Retailers</a> / {p.shop.name}</nav>

        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="flex items-center gap-3 text-[1.5rem] font-semibold leading-tight tracking-tight sm:text-[1.6rem]"><span aria-hidden="true" className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent"><Icon name="shop" className="h-6 w-6" /></span><span className="min-w-0">{p.shop.name}</span></h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-vault-muted">
              {usable ? <span className="font-mono text-vault-ink">{p.shop.phone}</span> : p.shop.phone ? <span className="font-mono text-[#8e2318]">“{p.shop.phone}”</span> : <span>No phone</span>}
              <span aria-hidden>·</span><span>Calls: {callsLabel}</span>
              {p.shop.route && <><span aria-hidden>·</span><span>{p.shop.route}{p.shop.sr ? ` (SR ${p.shop.sr})` : ""}</span></>}
            </p>
            {chips.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Status">{chips.map(([t, l]) => <Chip key={l} tone={t}>{l}</Chip>)}</div>}
          </div>
          <div className="flex flex-wrap gap-2">
            <ActionLink primary href={urgent ? `/dashboard/follow-up/${urgent.id}` : "#"} blocked={followBlocked}>Follow up</ActionLink>
            <ActionLink href={urgent ? `/dashboard/follow-up/${urgent.id}?mode=visit` : "#"} blocked={followBlocked}>Record a visit</ActionLink>
            <a className={secondaryBtn} href={`/dashboard/add-records?shopId=${p.shop.id}`}>Add invoice</a>
            <a className={secondaryBtn} href={`/dashboard/settlement?shopId=${p.shop.id}${urgent ? `&invoiceId=${urgent.id}` : ""}#record`}>Record cash</a>
          </div>
        </div>

        <div className="mt-4 grid gap-2">
          {contact.optedOut && (
            <Notice tone="stop" action={urgent ? <a className="text-sm font-semibold" href={`/dashboard/follow-up/${urgent.id}?mode=inbound`}>They contacted us →</a> : undefined}>
              <b>Asked not to be contacted</b> on {formatDateBD(String(contact.optedOutAt).slice(0, 10))}. Calls, visits and bill links are blocked.
            </Notice>
          )}
          {contact.phoneState === "invalid" && (
            <Notice tone="warn" action={<a className="text-sm font-semibold" href="#contact">Correct the number →</a>}>
              <b>Invalid phone number</b> “{p.shop.phone}”. Calls and WhatsApp are blocked until it is corrected.
            </Notice>
          )}
          {hoursBlock && !contact.optedOut && <Notice tone="info">{hoursBlock.detail}</Notice>}
          {staleBkash.length > 0 && (
            <Notice tone="warn" action={<a className="text-sm font-semibold" href="/dashboard/settlement#bkash">Check on Payments →</a>}>
              {staleBkash.length} bKash attempt{staleBkash.length === 1 ? " is" : "s are"} still marked pending on a bill that is already settled. Nothing to collect — the owner checks it.
            </Notice>
          )}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile label="Owed" value={formatTaka(m.owed)} hint={`${m.open_invoices} unpaid bill${m.open_invoices === 1 ? "" : "s"}`} icon="wallet" />
          <StatTile label="Overdue" value={formatTaka(m.overdue)} tone={m.overdue > 0 ? "warn" : undefined} hint={m.disputed > 0 ? `${formatTaka(m.disputed)} disputed` : "Past due date"} icon="clock" />
          <StatTile label="Pending — not counted" value={formatTaka(m.reported + pendingBkashTotal)} tone={m.reported + pendingBkashTotal > 0 ? "info" : undefined}
            hint={[m.reported > 0 ? `${formatTaka(m.reported)} cash reported` : "", pendingBkashTotal > 0 ? `${formatTaka(pendingBkashTotal)} bKash in progress` : ""].filter(Boolean).join(" · ") || "Nothing waiting"} icon="pause" />
          <StatTile label="Unallocated cash" value={formatTaka(unallocatedTotal)} hint={unallocatedTotal > 0 ? "Confirmed, not on a bill yet" : "None"} href={rec.unallocated[0] ? `/dashboard/settlement?cash=${rec.unallocated[0].id}` : undefined} tone={unallocatedTotal > 0 ? "warn" : undefined} icon="receipt" />
        </div>

        {/* v0.27.0: jump links to the sections below (same page, same order). */}
        <nav aria-label="Sections" className="mt-5 flex gap-1.5 overflow-x-auto pb-1 text-sm">
          {[["invoices", "Invoices"], ["payments", "Payments"], ["agreements", "Agreements"], ["disputes", "Disputes"], ["follow-ups", "Activity"], ["contact", "Contact"]].map(([id, label]) => (
            <a key={id} href={`#${id}`} className="inline-flex min-h-9 shrink-0 items-center rounded-full border border-hairline bg-surface px-3 font-medium text-vault-muted hover:border-vault-gold hover:text-vault-ink">{label}</a>
          ))}
        </nav>

        <div className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-5">
            {next.length > 0 && (
              <Card title="Next step">
                <ul className="space-y-1 text-sm">{next.map((n) => <li key={n.text}><a className="font-medium text-vault-gold hover:text-vault-goldsoft" href={n.href}>{n.text} →</a></li>)}</ul>
              </Card>
            )}

            <Card id="invoices" title="Invoices" chip={<Chip tone={m.open_invoices ? "warn" : "ok"}>{m.open_invoices} unpaid</Chip>}>
              {p.invoices.length === 0 ? <Empty>No invoices yet.</Empty> : (
                <div className="-mx-4 -my-3 overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="border-b border-hairline text-left text-xs text-vault-muted"><tr>
                      <th className={th}>Invoice</th><th className={th}>Due</th>
                      <th className={`${th} hidden text-right sm:table-cell`}>Amount</th><th className={`${th} hidden text-right sm:table-cell`}>Paid + credited</th>
                      <th className={`${th} text-right`}>Remaining</th><th className={th}>Status</th></tr></thead>
                    <tbody>{p.invoices.map((i) => (
                      <tr key={i.id} className="border-b border-hairline last:border-b-0">
                        <td className="whitespace-nowrap px-2 py-2 sm:px-3 font-mono"><a className="hover:text-vault-goldsoft" href={`/dashboard/evidence?invoice=${encodeURIComponent(i.number)}`}>{i.number}</a></td>
                        <td className="whitespace-nowrap px-2 py-2 sm:px-3">{formatDateBD(i.due_date)}{i.days_overdue > 0 && i.status === "OPEN" ? <span className="block text-xs text-[#7a5500]">{i.days_overdue}d late</span> : ""}
                          {origDue.get(i.id) && origDue.get(i.id) !== i.due_date.slice(0, 10) && <span className="block text-xs text-vault-muted">moved from {formatDateBD(origDue.get(i.id)!)} because the delivery was late</span>}</td>
                        <td className="hidden whitespace-nowrap px-2 py-2 sm:px-3 text-right font-mono tabular-nums sm:table-cell">{formatTaka(i.amount)}</td>
                        <td className="hidden whitespace-nowrap px-2 py-2 sm:px-3 text-right font-mono tabular-nums sm:table-cell">{formatTaka(i.allocated + i.credited)}</td>
                        <td className="whitespace-nowrap px-2 py-2 sm:px-3 text-right font-mono font-semibold tabular-nums">{formatTaka(i.remaining)}</td>
                        <td className="px-2 py-2 sm:px-3">{i.status === "DISPUTED" ? <Chip tone="stop">Disputed{i.disputed_amount ? ` ${formatTaka(i.disputed_amount)}` : ""}</Chip>
                          : i.status === "SETTLED" ? <Chip tone="ok">Paid</Chip> : i.status === "OPEN" ? (i.remaining > 0 ? <Chip tone={i.days_overdue > 0 ? "warn" : "info"}>Open</Chip> : <Chip>Open</Chip>)
                          : <Chip tone="warn">{statusLabel(i.status)}</Chip>}</td>
                      </tr>))}</tbody>
                  </table>
                </div>
              )}
            </Card>

            <Card id="payments" title="Payments" chip={pendingBkash.length ? <Chip tone="info">{pendingBkash.length} bKash pending</Chip> : undefined}>
              {rec.payments.length === 0 && rec.bkashAttempts.length === 0 && rec.unallocated.length === 0 ? <Empty>No payments recorded.</Empty> : (
                <div className="grid gap-4">
                  {rec.bkashAttempts.length > 0 && (
                    <div>
                      <h3 className="text-xs font-semibold text-vault-muted">bKash payments started by the retailer</h3>
                      <p className="mt-0.5 text-xs text-vault-muted">Started is not paid: only “Confirmed by bKash” changes the balance.</p>
                      <ul className="mt-2 divide-y divide-hairline rounded-lg border border-hairline text-sm">
                        {rec.bkashAttempts.slice(0, 10).map((a) => (
                          <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                            <span><b className="font-mono">{formatTaka(a.amount)}</b> · {a.invoice} <span className="text-vault-muted">· {when(a.at)}{a.environment === "sandbox" ? " · sandbox test" : ""}</span></span>
                            <Chip tone={BK[a.state]?.[0] ?? "muted"}>{BK[a.state]?.[1] ?? a.state}{a.reconciling ? " · in reconciliation" : ""}</Chip>
                          </li>))}
                      </ul>
                    </div>
                  )}
                  {rec.unallocated.length > 0 && (
                    <div>
                      <h3 className="text-xs font-semibold text-vault-muted">Confirmed cash not yet on a bill</h3>
                      <ul className="mt-2 divide-y divide-hairline rounded-lg border border-hairline text-sm">
                        {rec.unallocated.map((u) => (
                          <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                            <span><b className="font-mono">{formatTaka(u.unallocated)}</b> unallocated{u.unallocated !== u.amount ? ` of ${formatTaka(u.amount)} received` : ""} <span className="text-vault-muted">· {formatDateBD(u.paidAt)}</span></span>
                            <a className="text-sm font-semibold text-vault-gold" href={`/dashboard/settlement?cash=${u.id}`}>Assign to bills →</a>
                          </li>))}
                      </ul>
                    </div>
                  )}
                  {rec.payments.length > 0 && (
                    <div>
                      <h3 className="text-xs font-semibold text-vault-muted">Recorded payments</h3>
                      <ul className="mt-2 divide-y divide-hairline rounded-lg border border-hairline text-sm">
                        {rec.payments.slice(0, 20).map((x) => (
                          <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                            <span><b className="font-mono">{formatTaka(x.amount)}</b> · {x.source === "CASH" ? "Cash" : x.source === "BKASH" ? "bKash" : x.source.toLowerCase()}{x.invoice ? ` · ${x.invoice}` : " · no bill named"} <span className="text-vault-muted">· {when(x.at)}</span></span>
                            <Chip tone={PAY_TONE[x.state]}>{PAY_STATE[x.state][0]}</Chip>
                          </li>))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </Card>

            <Card id="agreements" title="Agreements">
              <div className="grid gap-4">
                <div>
                  <h3 className="text-xs font-semibold text-vault-muted">Proposals — the retailer answers</h3>
                  {rec.proposals.length === 0 ? <Empty>No proposals.</Empty> : (
                    <ul className="mt-2 divide-y divide-hairline rounded-lg border border-hairline text-sm">
                      {rec.proposals.slice(0, 10).map((x) => (
                        <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                          <span><b className="font-mono">{formatTaka(x.amount)}</b> by {formatDateBD(x.date)} · {x.invoice} <span className="text-vault-muted">· {x.by}, {x.channel.replace("_", " ")}</span></span>
                          <Chip tone={x.status === "awaiting_retailer" ? "info" : x.status === "confirmed" ? "ok" : "muted"}>{PROPOSAL_STATE[x.status] ?? x.status}{x.decidedVia === "retailer-in-person" ? " (in person)" : x.decidedVia === "retailer-link" ? " (their link)" : ""}</Chip>
                        </li>))}
                    </ul>
                  )}
                </div>
                <div>
                  <h3 className="text-xs font-semibold text-vault-muted">Confirmed commitments — original terms</h3>
                  {rec.commitments.length === 0 ? <Empty>None yet.</Empty> : (
                    <ul className="mt-2 divide-y divide-hairline rounded-lg border border-hairline text-sm">
                      {rec.commitments.slice(0, 10).map((x) => (
                        <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                          <span><b className="font-mono">{formatTaka(x.amount)}</b> by {formatDateBD(x.date)} · {x.invoice}</span>
                          <Chip tone={x.status === "LOCKED" && x.date < todayISO ? "warn" : x.status === "KEPT" ? "ok" : x.status === "BROKEN" ? "stop" : x.status === "REVIEW" ? "info" : "muted"}>
                            {x.status === "LOCKED" && x.date < todayISO ? "Date passed — not paid" : x.status === "REVIEW" ? "Under review after a later decision" : PROMISE_STATE[x.status] ?? x.status}</Chip>
                        </li>))}
                    </ul>
                  )}
                </div>
                <div>
                  <OurCommitments shopId={p.shop.id} rows={ours.map((c) => ({ ...c, created_at: String(c.created_at), closed_at: c.closed_at ? String(c.closed_at) : null }))}
                    invoices={p.invoices.filter((i) => i.remaining > 0).map((i) => ({ id: i.id, number: i.number }))}
                    users={users.filter((u) => u.active === 1 && u.role !== "sr").map((u) => ({ id: u.id, username: u.username }))} />
                </div>
              </div>
            </Card>

            <Card id="disputes" title="Disputes" chip={openDisputes.length ? <Chip tone="stop">{openDisputes.length} open</Chip> : undefined}
              actions={openDisputes.length ? <a className="text-sm font-semibold text-vault-gold hover:text-vault-goldsoft" href="/dashboard/disputes">Open cases →</a> : undefined}>
              {rec.disputes.length === 0 ? <Empty>No disputes.</Empty> : (
                <ul className="divide-y divide-hairline text-sm">
                  {rec.disputes.map((d) => (
                    <li key={d.id} className="py-2 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span><b>{d.reference}</b> · {d.invoice} · {d.amount ? <><span className="font-mono">{formatTaka(d.amount)}</span> disputed when opened · {formatTaka(d.remaining)} still owed now</> : <>whole bill disputed · <span className="font-mono">{formatTaka(d.remaining)}</span> still owed now</>}{d.status === "OPEN" ? " · whole bill paused until decided" : ""}</span>
                        <Chip tone={d.status === "OPEN" ? "stop" : "muted"}>{d.status === "OPEN" ? "Open — bill paused" : d.outcome ? DISPUTE_OUTCOME[d.outcome] ?? "Decided" : "Closed"}</Chip>
                      </div>
                      {d.reason && <p className="mt-0.5 text-vault-muted">Retailer said: “{d.reason}”</p>}
                      {d.decision && <p className="mt-0.5">Decision{d.decidedAt ? ` (${formatDateBD(d.decidedAt.slice(0, 10))})` : ""}: {decisionTextWithoutOutcome(d.decision)}</p>}
                    </li>))}
                </ul>
              )}
            </Card>

            <Card id="follow-ups" title="Activity">
              {rec.followUps.length === 0 ? <Empty>No follow-up recorded yet.</Empty> : (
                <ul className="divide-y divide-hairline text-sm">
                  {rec.followUps.slice(0, 10).map((x) => (
                    <li key={x.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2 first:pt-0">
                      <span><b>{outcomeLabel(x.result)}</b> · {x.invoice} <span className="text-vault-muted">· {x.channel === "phone" ? (x.initiatedBy === "retailer" ? "they phoned us" : "phone call") : x.channel === "visit" ? "shop visit" : x.channel === "in_person" ? "at the office" : "recorded"} · {x.by}{x.reviewOn ? ` · next ${formatDateBD(x.reviewOn)}` : ""}</span></span>
                      <span className="text-xs text-vault-muted">{when(x.at)}</span>
                      {x.note && <p className="w-full text-vault-muted">{x.note}</p>}
                    </li>))}
                </ul>
              )}
              <details id="timeline" className="mt-3 border-t border-hairline pt-3 text-sm"><summary className="cursor-pointer font-semibold text-vault-gold">Full record ({p.timeline.length} {p.timeline.length === 1 ? "entry" : "entries"})</summary>
                <ol className="mt-3 space-y-2">{p.timeline.map((t, k) => (
                  <li key={k} className={`border-l-4 pl-3 ${STATE_CLS[t.state] ?? "border-hairline"}`}>
                    <p><span className="font-semibold">{t.title}</span> <span className="text-xs text-vault-muted">· {STATE_LABEL[t.state]} · {when(t.at)}</span></p>
                    <p className="text-vault-muted">{t.detail}</p>
                  </li>))}</ol>
              </details>
            </Card>
          </div>

          <aside className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-5">
            <Card id="contact" title="Contact" chip={contact.optedOut ? <Chip tone="stop">Do not contact</Chip> : contact.phoneState === "invalid" ? <Chip tone="warn">Fix phone</Chip> : undefined}>
              <Facts rows={[
                ["Phone", usable ? <span className="font-mono">{p.shop.phone}</span> : p.shop.phone ? <span className="text-[#8e2318]">Invalid — “{p.shop.phone}”</span> : "None"],
                ["Calls", <>{callsLabel}{c.granted_by && kind === "attested" ? ` (${c.granted_by})` : ""}</>],
                ["Contact hours", windowLabel(contact.window)],
                ["Prefers", <>{p.shop.preferred_contact ? PREF[p.shop.preferred_contact] : "Not recorded"}{p.shop.contact_note ? ` — ${p.shop.contact_note}` : ""}</>],
                ["Weekly limit", role === "admin" ? (p.shop.weekly_cap ? formatTaka(p.shop.weekly_cap) : "Not set") : "Owner only"],
                ["Credit limit", p.shop.credit_limit === null ? "Not set" : formatTaka(p.shop.credit_limit)],
                ["Since", formatDateBD(p.shop.created_at.slice(0, 10))],
              ]} />
              <RetailerContact shopId={p.shop.id} name={p.shop.name} phone={p.shop.phone} preferred={p.shop.preferred_contact} note={p.shop.contact_note} role={role} permission={permission} />
            </Card>
            <Card title="Bill link" chip={reachBlocked ? <Chip tone={contact.optedOut ? "stop" : "muted"}>{contact.optedOut ? "Blocked" : "Not now"}</Chip> : undefined}>
              {reachBlocked ? (
                <p className="text-sm text-vault-muted">{reachBlocked} The link cannot be made or sent{contact.optedOut ? "" : " until contact hours open"}.</p>
              ) : (
                <>
                  <p className="text-xs text-vault-muted">Private, one use, 24 hours. The retailer sees their bills and answers proposals.</p>
                  <RetailerLinkPanel shops={[{ id: p.shop.id, name: p.shop.name, phone: p.shop.phone }]} />
                </>
              )}
            </Card>
          </aside>
        </div>
      </div>
    </>
  );
}
