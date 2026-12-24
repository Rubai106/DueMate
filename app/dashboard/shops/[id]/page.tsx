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
import { Avatar, ActionLink, Chip, Facts, Notice, Page, PageHeader, SectionLabel, moneyCls, primaryBtn, secondaryBtn, tableCls, tdCls, thCls, type Tone } from "../../kit";
import { Split, Tabs } from "../../charts";
import MoneyBar from "../../MoneyBar";
import Timeline, { type EventGroup, type ShopEvent } from "./Timeline";
import { windowLabel } from "@/lib/contact-window";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// One look at the shop: who they are, what they owe and in which state, and
// the next thing to do. Everything recorded sits in tabs below; the old
// anchors (#invoices, #payments, #agreements, #disputes, #follow-ups,
// #contact) open their tab. Contact actions are disabled, with the reason,
// when the retailer opted out, the number is invalid, or it is outside
// contact hours; the server refuses the same actions (lib/contact-status.ts,
// lib/follow-up.ts, the link route).
// v0.25.0 — the retailer profile: everything about one retailer in one
// place. Money uses the same definitions as Today (lib/money.ts); every
// record says how certain it is (verified, reported, proposed, confirmed,
// disputed). Staff of this workspace only.
const STATE_LABEL: Record<string, string> = {
  verified: "Verified", reported: "Reported — not verified", disputed: "Disputed", agreed: "Confirmed by the retailer",
  proposed: "Proposed — not confirmed", ours: "Our commitment", info: "Record", unknown: "Unknown",
};
const STATE_TONE: Record<string, Tone> = { verified: "ok", reported: "warn", disputed: "stop", agreed: "info", proposed: "info" };
const EVENT_GROUP: Record<string, EventGroup> = {
  invoice: "money", payment: "money", payment_confirmation: "money", reversal: "money", credit_note: "money", balance_confirmation: "money",
  proposal: "promises", commitment: "promises", our_commitment: "promises", dispute: "problems",
  follow_up: "contact", visit: "contact", contact: "contact", consent: "contact",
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
// The record keeps codes for the audit; the timeline says them in words.
const plain = (t: string) => readable(t).replace(/^via seed-demo.*$/, "For practice only").replace(/\bstaff:/g, "").replace(/ · version \S+/, "").replace(/\bretailer[- ]link\b/g, "bill link").replace(/ · ai-calls\b/, "").replace(" · No blocking policy condition.", "");
const PROMISE_EVENT: Record<string, [string, Tone]> = { "Commitment locked": ["Promise agreed", "info"], "Commitment kept": ["Promise kept", "ok"], "Commitment broken": ["Promise missed", "stop"], "Commitment expired": ["Promise missed", "stop"], "Commitment cancelled": ["Promise cancelled", "muted"] };
const sentence = (t: string) => { const w = t.replace(/^Contact · /, "").replace(/\bretailer link\b/, "bill link"); return w.charAt(0).toUpperCase() + w.slice(1); };
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { timeZone: "Asia/Dhaka", hour: "2-digit", minute: "2-digit" });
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
    : kind === "demo" ? "For practice only"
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
  const latest = p.invoices.filter((i) => i.status === "OPEN" && i.remaining > 0 && i.days_overdue <= 0).sort((a, b) => a.due_date.localeCompare(b.due_date))[0];
  const paused = m.disputed + m.on_hold, cashHref = `/dashboard/settlement?shopId=${p.shop.id}${urgent ? `&invoiceId=${urgent.id}` : ""}#record`;
  // Paid means verified money only; credit notes are named apart.
  const billParts = (i: (typeof p.invoices)[number]): [Tone, number][] => [["ok", i.allocated], ["ok", i.credited], [i.status === "WRITTEN_OFF" ? "muted" : i.status !== "OPEN" ? "stop" : i.days_overdue > 0 ? "warn" : "muted", i.remaining]];
  const billWords = (i: (typeof p.invoices)[number]) => i.allocated + i.credited === 0 ? "Nothing paid yet"
    : [i.allocated > 0 ? `${formatTaka(i.allocated)} paid` : "", i.credited > 0 ? `${formatTaka(i.credited)} credited` : ""].filter(Boolean).join(" · ");
  // A follow-up in the full record gets its plain outcome, who and next date
  // from the follow-up list, where it is still in that list (the latest 50).
  const reviewAt = new Map(rec.followUps.map((x) => [x.at, x]));
  const CHANNEL: Record<string, string> = { phone: "phone call", visit: "shop visit", in_person: "at the office" };
  const events: ShopEvent[] = p.timeline.map((t) => {
    const f = t.kind === "follow_up" ? reviewAt.get(t.at) : undefined;
    return {
      day: day(t.at), time: clock(t.at), group: EVENT_GROUP[t.kind] ?? "other", tone: PROMISE_EVENT[t.title]?.[1] ?? STATE_TONE[t.state] ?? "muted",
      title: t.kind === "follow_up" ? outcomeLabel(f?.result ?? t.title.replace(/^Follow-up: /, "")) : PROMISE_EVENT[t.title]?.[0] ?? sentence(t.title),
      detail: f ? [f.invoice, f.initiatedBy === "retailer" && f.channel === "phone" ? "they phoned us" : CHANNEL[f.channel ?? ""] ?? "recorded", f.by, f.reviewOn ? `next ${formatDateBD(f.reviewOn)}` : "", f.note ?? ""].filter(Boolean).join(" · ") : plain(t.detail),
      state: t.kind === "consent" || t.state === "info" ? "" : STATE_LABEL[t.state],
    };
  });
  const none = (text: string, action?: ReactNode) => <div className="rounded-2xl bg-[#f3f7f5] px-5 py-8 text-center"><p className="text-vault-muted">{text}</p>{action && <div className="mt-4">{action}</div>}</div>;
  const waiting: [string, number, string, string][] = [];
  if (m.reported > 0) waiting.push(["Cash waiting to be confirmed", m.reported, "/dashboard/settlement#verify", "Check it"]);
  if (pendingBkashTotal > 0) waiting.push(["bKash waiting to be confirmed", pendingBkashTotal, "#payments", "See it"]);
  if (unallocatedTotal > 0) waiting.push(["Confirmed cash, no bill chosen", unallocatedTotal, `/dashboard/settlement?cash=${rec.unallocated[0].id}`, "Choose the bill"]);
  const bills = p.invoices.length === 0 ? none("No bill yet.", <a className={primaryBtn} href={`/dashboard/add-records?shopId=${p.shop.id}#bill`}>Write the first bill</a>) : (
    <>
      <ul className="-mt-2 divide-y divide-hairline sm:hidden">
        {p.invoices.map((i) => (
          <li key={i.id} className="grid gap-2 py-3.5">
            <span className="flex items-center justify-between gap-3"><a className="inline-flex min-h-11 min-w-0 items-center font-semibold [overflow-wrap:anywhere] hover:text-vault-goldsoft" href={evidence(i.number)}>{i.number}</a><span className={`shrink-0 text-[1.05rem] font-semibold ${moneyCls}`}>{formatTaka(i.remaining)}</span></span>
            <MoneyBar of={i.amount} parts={billParts(i)} />
            <span className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5 text-[0.82rem] text-vault-muted"><span>{billWords(i)}{i.remaining !== i.amount && <> · of {formatTaka(i.amount)}</>}<span className="block">Due {formatDateBD(i.due_date)}</span>{moved(i)}</span>{invoiceStatus(i)}</span>
          </li>))}
      </ul>
      <table className={`${tableCls} hidden sm:table`}>
        <caption className="sr-only">Bills, unpaid first. The bar shows how much of each bill is paid.</caption>
        <thead><tr>
          <th scope="col" className={`${thCls} pl-0`}>Bill</th><th scope="col" className={thCls}>Due</th><th scope="col" className={thCls}>State</th>
          <th scope="col" className={`${thCls} w-[30%]`}>Paid and still owed</th><th scope="col" className={`${thCls} text-right`}>Bill amount</th>
          <th scope="col" className={`${thCls} pr-0 text-right`}>Still owed</th></tr></thead>
        <tbody>{p.invoices.map((i) => (
          <tr key={i.id} className="[&:last-child>td]:border-b-0 hover:bg-[#f7f9f8] [&>td]:align-middle">
            <td className={`${tdCls} whitespace-nowrap pl-0`}><a className="inline-flex min-h-10 items-center text-[0.95rem] font-semibold hover:text-vault-goldsoft" href={evidence(i.number)}>{i.number}</a></td>
            <td className={tdCls}><span className="whitespace-nowrap">{formatDateBD(i.due_date)}</span>{moved(i)}</td>
            <td className={tdCls}>{invoiceStatus(i)}</td>
            <td className={tdCls}><MoneyBar of={i.amount} parts={billParts(i)} /><span className="mt-1.5 block text-[0.82rem] text-vault-muted">{billWords(i)}</span></td>
            <td className={`${tdCls} whitespace-nowrap ${moneyCls}`}>{formatTaka(i.amount)}</td>
            <td className={`${tdCls} whitespace-nowrap pr-0 text-[0.98rem] font-semibold ${moneyCls}`}>{formatTaka(i.remaining)}</td>
          </tr>))}</tbody>
      </table>
    </>
  );
  const payments = !hasPayments ? none("No payment recorded yet.") : (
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
                        what={<>{x.source === "CASH" ? "Cash" : x.source === "BKASH" ? "bKash" : x.source.toLowerCase()}{x.invoice ? ` · ${x.invoice}` : " · no bill named"}{x.state === "verified" && x.receiptCode ? <> · <a className="inline-flex min-h-9 items-center font-semibold text-vault-gold hover:text-vault-goldsoft" href={`/receipts/verify?code=${x.receiptCode}`}>Receipt</a></> : null}</>} />))}
                  </Group>
                )}
              </div>
  );
  const promises = (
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
                      end={<Chip tone={x.status === "LOCKED" && x.date < todayISO ? "warn" : x.status === "KEPT" ? "ok" : x.status === "BROKEN" ? "stop" : x.status === "REVIEW" || x.status === "LOCKED" ? "info" : "muted"}>
                        {x.status === "LOCKED" && x.date < todayISO ? "Date passed — not paid" : x.status === "REVIEW" ? "Under review after a later decision" : PROMISE_STATE[x.status] ?? x.status}</Chip>} />))}
                </Group>
              )}
              <OurCommitments shopId={p.shop.id} rows={ours.map((c) => ({ ...c, created_at: String(c.created_at), closed_at: c.closed_at ? String(c.closed_at) : null }))}
                invoices={p.invoices.filter((i) => i.remaining > 0).map((i) => ({ id: i.id, number: i.number }))}
                users={users.filter((u) => u.active === 1 && u.role !== "sr").map((u) => ({ id: u.id, username: u.username }))} />
            </div>
  );
  const problems = rec.disputes.length === 0 ? none("No problem reported on this shop’s bills.") : (
    <>
      {openDisputes.length > 0 && <a className={`mb-3 ${secondaryBtn}`} href="/dashboard/disputes">Open cases →</a>}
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
    </>
  );
  const contactTab = (
    <div className="grid items-start gap-x-12 gap-y-8 lg:grid-cols-2">
      <section aria-labelledby="contact-h"><h2 id="contact-h" className="mb-3 flex items-center gap-2 text-[1.05rem] font-bold">How to reach them {contact.optedOut ? <Chip tone="stop">Do not contact</Chip> : contact.phoneState === "invalid" ? <Chip tone="warn">Fix phone</Chip> : null}</h2>
              <Facts rows={[
                ["Phone", usable ? <span className="font-mono">{p.shop.phone}</span> : p.shop.phone ? <span className="text-[#8e2318]">Invalid — “{p.shop.phone}”</span> : "None"],
                ["Call permission", <>{callsLabel}{c.granted_by && kind === "attested" ? ` (${c.granted_by})` : ""}</>],
                ["Contact hours", windowLabel(contact.window)],
                ["Address", p.shop.address ?? "Not written down"],
                ["Best way to reach them", <>{p.shop.preferred_contact ? PREF[p.shop.preferred_contact] : "Not chosen yet"}{p.shop.contact_note ? ` — ${p.shop.contact_note}` : ""}</>],
                ["Retailer’s weekly limit", role === "admin" ? (p.shop.weekly_cap ? formatTaka(p.shop.weekly_cap) : "Not set") : "Owner only"],
                ["Credit limit", p.shop.credit_limit === null ? "Not set" : formatTaka(p.shop.credit_limit)],
                ["Added", day(p.shop.created_at)],
              ]} />
              <RetailerContact shopId={p.shop.id} name={p.shop.name} phone={p.shop.phone} preferred={p.shop.preferred_contact} note={p.shop.contact_note} address={p.shop.address} role={role} permission={permission} />
      </section>
      <Block title="Bill link" chip={reachBlocked ? <Chip tone={contact.optedOut ? "stop" : "muted"}>{contact.optedOut ? "Blocked" : "Not now"}</Chip> : undefined}>
              {reachBlocked ? (
                <p className="text-sm text-vault-muted">{reachBlocked} The link cannot be made or sent{contact.optedOut ? "" : " until contact hours open"}.</p>
              ) : (
                <>
                  <p className="text-sm text-vault-muted">Private, one use, 24 hours. The retailer sees their bills and answers proposals.</p>
                  <RetailerLinkPanel shops={[{ id: p.shop.id, name: p.shop.name, phone: p.shop.phone }]} />
                </>
              )}
      </Block>
    </div>
  );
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
          actions={<div className="flex flex-wrap gap-2 max-sm:[&>*]:!px-2.5 max-sm:[&>*]:!text-[0.85rem]">
            <a className={secondaryBtn} href={`/dashboard/add-records?shopId=${p.shop.id}`}>Add invoice</a>
            <a className={secondaryBtn} href={`/statement/${p.shop.id}`}>Statement</a>
            <ActionLink href={urgent ? `/dashboard/follow-up/${urgent.id}?mode=visit` : "#"} blocked={followBlocked}>Record a visit</ActionLink>
          </div>} />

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

        <section aria-label="Balance and next step" className="mt-5 grid rounded-2xl border border-hairline lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <div className="min-w-0 p-5 sm:p-6">
            <h2 className="text-sm text-vault-muted">Owed</h2>
            <p className="font-mono text-[2.3rem] font-bold leading-tight tracking-[-0.035em] tabular-nums">{formatTaka(m.owed)}</p>
            <p className="text-sm text-vault-muted">{m.open_invoices === 0 ? "No unpaid bill" : `${m.open_invoices} unpaid bill${m.open_invoices === 1 ? "" : "s"}${m.overdue_invoices > 0 ? `, ${m.overdue_invoices} late` : ""}`}</p>
            {m.owed > 0 && <div className="mt-4"><Split parts={[
              { key: "late", label: "Late", value: m.overdue, tone: "warn" as Tone, href: "#invoices" },
              { key: "notdue", label: "Not due yet", value: m.collectible - m.overdue, tone: "muted" as Tone, href: "#invoices" },
              { key: "paused", label: "Disputed or on hold", value: paused, tone: "stop" as Tone, href: openDisputes.length ? "#disputes" : "#invoices" },
            ].filter((x) => x.value > 0)} /></div>}
            {waiting.length > 0 && (
              <div className="mt-3 border-t border-hairline pt-3">
                <h3 className="text-sm font-semibold">Not taken off the balance yet</h3>
                <ul>{waiting.map(([label, n, href, go]) => <li key={label}><a href={href} className="flex min-h-11 flex-wrap items-center gap-x-3 text-[0.92rem] hover:text-vault-gold"><span className="min-w-0 flex-1">{label}</span><span className="font-mono font-semibold tabular-nums">{formatTaka(n)}</span><span className="font-semibold text-vault-gold">{go} →</span></a></li>)}</ul>
              </div>
            )}
          </div>
          <div className="flex min-w-0 flex-col border-t border-hairline p-5 sm:p-6 lg:border-l lg:border-t-0">
            <h2 id="next-h" className="text-sm text-vault-muted">Next step</h2>
            {next.length > 0 ? (
              <ul className="mt-1 grid gap-1">{next.map((n) => (
                <li key={n.text} className="text-[1.1rem] font-semibold leading-snug">{n.href.startsWith("/dashboard/follow-up/") ? n.text
                  : <a className="block py-2 hover:text-vault-gold" href={n.href}>{n.text} <span aria-hidden="true" className="text-vault-gold">→</span></a>}</li>))}</ul>
            ) : <p className="mt-1 text-[1.1rem] font-semibold leading-snug">{followBlocked && m.owed > 0 ? followBlocked : latest ? `Nothing is late. ${latest.number} is due ${formatDateBD(latest.due_date)}.` : p.invoices.length ? "Nothing to do. This shop owes nothing you can ask for now." : "Write down this shop’s first bill."}</p>}
            <div className="mt-auto flex flex-wrap gap-2 pt-5 [&>*]:flex-1 [&>*]:whitespace-nowrap">
              {p.invoices.length === 0 ? <a className={primaryBtn} href={`/dashboard/add-records?shopId=${p.shop.id}#bill`}>Write a bill</a> : <>
                <ActionLink primary href={urgent ? `/dashboard/follow-up/${urgent.id}` : "#"} blocked={followBlocked}>Follow up</ActionLink>
                <a className={secondaryBtn} href={cashHref}>Write down cash</a>
              </>}
            </div>
          </div>
        </section>

        <div className="mt-7"><Tabs label="Sections" tabs={[
          { id: "invoices", label: "Bills", count: p.invoices.length, content: bills },
          { id: "payments", label: "Payments", count: rec.payments.length + rec.bkashAttempts.length + rec.unallocated.length, content: payments },
          { id: "agreements", label: "Promises", count: rec.proposals.length + rec.commitments.length + ours.length, content: promises },
          { id: "disputes", label: "Problems", count: rec.disputes.length, content: problems },
          { id: "follow-ups", label: "Activity", count: p.timeline.length, content: <div id="activity"><div id="timeline">{events.length ? <Timeline events={events} /> : none("Nothing has happened with this shop yet.")}</div></div> },
          { id: "contact", label: "Contact", content: contactTab },
        ]} /></div>
      </Page>
    </>
  );
}

/** A titled half of the Contact tab. */
function Block({ title, chip, children }: { title: string; chip?: ReactNode; children: ReactNode }) {
  return <section aria-label={title}><h2 className="mb-3 flex items-center gap-2 text-[1.05rem] font-bold">{title} {chip}</h2>{children}</section>;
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
