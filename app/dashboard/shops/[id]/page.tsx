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

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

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

function Section({ id, title, children, aside }: { id: string; title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="scroll-mt-4 border-t border-hairline pt-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={`${id}-h`} className="text-base font-semibold">{title}</h2>{aside}
      </div>
      <div className="mt-2">{children}</div>
    </section>
  );
}
const empty = (t: string) => <p className="text-sm text-vault-muted">{t}</p>;

export default async function ShopProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { distributorId, role } = await dashboardSession();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id <= 0) notFound();
  const p = await shopProfile(distributorId, id, role);
  if (!p) notFound();
  const todayISO = dhakaTodayISO();
  const [ours, users, rec, money, origDue] = await Promise.all([
    listDistributorCommitments(distributorId, { shopId: id }), listUsers(distributorId), shopRecords(distributorId, id), moneyByShop(distributorId, todayISO, [id]),
    originalDueDates(distributorId),
  ]);
  const m = money.get(id) ?? EMPTY_POSITION;
  const usable = isUsableBDPhone(p.shop.phone);
  // Consent labelled by its actual source: a staff toggle is never
  // "allowed by the retailer" and does not authorise calls.
  const c = p.shop.contact;
  const kind = consentKind(c.channel ? { calls_allowed: c.allowed ? 1 : 0, channel: c.channel, scope: c.scope ?? undefined,
    consent_version: c.consent_version, consent_granted_at: c.consent_granted_at, withdrawn_at: c.withdrawn_at } : null);
  const retailerWithdrew = c.withdrawn && (c.channel ?? "").startsWith("retailer");
  const permission = retailerWithdrew ? "withdrawn" : ["retailer", "attested", "demo"].includes(kind) ? "allowed" : "none";
  const callsLabel = kind === "retailer" ? "allowed by the retailer (their bill link)"
    : kind === "attested" ? "retailer agreed — recorded by staff, not on their own link"
    : kind === "demo" ? "sample data — practice only"
    : retailerWithdrew ? "retailer asked not to be contacted"
    : c.withdrawn ? "switched off by staff"
    : c.allowed ? "switched on by staff only — not retailer permission, calls blocked"
    : "no permission yet";
  const urgent = p.invoices.filter((i) => i.status === "OPEN" && i.remaining > 0).sort((a, b) => b.days_overdue - a.days_overdue || b.remaining - a.remaining)[0];
  const position: [string, number, string, boolean?][] = [
    ["Owed", m.owed, "All unpaid bills after verified payments and approved credit notes"],
    ["Can be collected", m.collectible, "Open bills with no dispute or hold"],
    ["Overdue", m.overdue, "Part of the above past its due date"],
    ["Disputed", m.disputed, "Not asked for until a person decides"],
    ["On hold", m.on_hold, "Under review — not asked for"],
    ["Reported, not verified", m.reported, "Not counted until the owner verifies it", true],
    ["Confirmed commitments", m.committed, "Agreed dates — not money", true],
    ["Proposals awaiting retailer", m.proposed, "Not confirmed yet", true],
    ["Verified payments (all time)", p.money.verified, "Money the owner confirmed and matched to bills", true],
  ];
  const btn = "inline-flex min-h-11 items-center rounded-md border border-hairline px-3 text-sm font-semibold hover:border-vault-gold";
  return (
    <>
      <TopBar section="retailers" />
      <div className="mx-auto max-w-[1200px] px-5 pb-24 pt-4 min-[901px]:px-7">
        <nav aria-label="Breadcrumb" className="text-sm text-vault-muted"><a className="text-vault-gold hover:text-vault-goldsoft" href="/dashboard/retailers">Retailers</a> / {p.shop.name}</nav>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold">{p.shop.name}</h1>
            <p className="mt-0.5 text-sm text-vault-muted">
              {usable ? <span className="font-mono text-vault-ink">{p.shop.phone}</span> : <span className="text-[#7a5500]">No usable phone</span>}
              {" · "}Calls: {retailerWithdrew ? <span className="text-[#a1261b]">{callsLabel}</span> : callsLabel}
              {p.shop.preferred_contact && ` · Prefers ${PREF[p.shop.preferred_contact]?.toLowerCase()}`}
              {p.shop.route && ` · ${p.shop.route}${p.shop.sr ? ` (SR ${p.shop.sr})` : ""}`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {urgent && <a className="inline-flex min-h-11 items-center rounded-md bg-vault-gold px-4 text-sm font-semibold text-white hover:bg-vault-goldsoft" href={`/dashboard/follow-up/${urgent.id}`}>Follow up</a>}
            {urgent && <a className={btn} href={`/dashboard/follow-up/${urgent.id}?mode=visit`}>Record a visit</a>}
            <a className={btn} href={`/dashboard/add-records?shopId=${p.shop.id}`}>Add invoice</a>
            <a className={btn} href="/dashboard/settlement#record">Record cash received</a>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="order-1 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
            {p.next.length > 0 && (
              <section aria-label="Next steps" className="rounded-md border border-vault-gold/40 bg-vault-panel px-4 py-3">
                <h2 className="text-sm font-semibold">Next step</h2>
                <ul className="mt-1 space-y-1 text-sm">{p.next.map((n) => <li key={n.text}><a className="text-vault-gold hover:text-vault-goldsoft" href={n.href}>{n.text} →</a></li>)}</ul>
              </section>
            )}

            <Section id="invoices" title={`Invoices · ${m.open_invoices} unpaid`}>
              {p.invoices.length === 0 ? empty("No invoices yet.") : (
                <div className="overflow-x-auto rounded-md border border-hairline bg-vault-panel">
                  <table className="w-full text-sm">
                    <thead className="border-b border-hairline text-left text-xs text-vault-muted"><tr>
                      <th className="px-3 py-2 font-medium">Invoice</th><th className="px-3 py-2 font-medium">Due</th>
                      <th className="px-3 py-2 text-right font-medium">Amount</th><th className="hidden px-3 py-2 text-right font-medium sm:table-cell">Paid + credited</th>
                      <th className="px-3 py-2 text-right font-medium">Remaining</th><th className="px-3 py-2 font-medium">Status</th></tr></thead>
                    <tbody>{p.invoices.map((i) => (
                      <tr key={i.id} className="border-b border-hairline last:border-b-0">
                        <td className="px-3 py-2 font-mono">{i.number}</td>
                        <td className="px-3 py-2">{formatDateBD(i.due_date)}{i.days_overdue > 0 && i.status === "OPEN" ? <span className="text-[#7a5500]"> · {i.days_overdue}d late</span> : ""}
                          {origDue.get(i.id) && origDue.get(i.id) !== i.due_date.slice(0, 10) && <span className="block text-xs text-vault-muted">moved from {formatDateBD(origDue.get(i.id)!)} because the delivery was late</span>}</td>
                        <td className="whitespace-nowrap px-2 py-2 text-right font-mono tabular-nums sm:px-3">{formatTaka(i.amount)}</td>
                        <td className="hidden px-3 py-2 text-right font-mono tabular-nums sm:table-cell">{formatTaka(i.allocated + i.credited)}</td>
                        <td className="whitespace-nowrap px-2 py-2 text-right font-mono font-semibold tabular-nums sm:px-3">{formatTaka(i.remaining)}</td>
                        <td className="px-3 py-2">{i.status === "DISPUTED" ? <span className="text-[#a1261b]">Disputed {i.dispute_reference ?? ""}{i.disputed_amount ? ` · ${formatTaka(i.disputed_amount)}` : ""}</span>
                          : i.status === "SETTLED" ? "Paid" : i.status === "OPEN" ? (i.remaining > 0 ? <a className="text-vault-gold hover:text-vault-goldsoft" href={`/dashboard/follow-up/${i.id}`}>Open · follow up</a> : "Open")
                          : <span className="text-[#7a5500]">{statusLabel(i.status)}</span>}</td>
                      </tr>))}</tbody>
                  </table>
                </div>
              )}
            </Section>

            <Section id="agreements" title="Agreements">
              <h3 className="text-sm font-semibold text-vault-muted">Proposals — recorded by staff, answered by the retailer</h3>
              {rec.proposals.length === 0 ? empty("No proposals.") : (
                <ul className="mt-1 divide-y divide-hairline rounded-md border border-hairline bg-vault-panel text-sm">
                  {rec.proposals.slice(0, 10).map((x) => (
                    <li key={x.id} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                      <span><b>{formatTaka(x.amount)}</b> by {formatDateBD(x.date)} · {x.invoice} <span className="text-vault-muted">· recorded by {x.by} after a {x.channel.replace("_", " ")} conversation</span></span>
                      <span className={x.status === "awaiting_retailer" ? "font-semibold" : "text-vault-muted"}>{PROPOSAL_STATE[x.status] ?? x.status}{x.decidedVia === "retailer-in-person" ? " (in person, staff-attested)" : x.decidedVia === "retailer-link" ? " (on their link)" : ""}</span>
                    </li>))}
                </ul>
              )}
              <h3 className="mt-4 text-sm font-semibold text-vault-muted">Confirmed commitments</h3>
              {rec.commitments.length === 0 ? empty("None yet. A commitment exists only after the retailer answers a proposal — on their link, or staff-attested in person.") : (
                <ul className="mt-1 divide-y divide-hairline rounded-md border border-hairline bg-vault-panel text-sm">
                  {rec.commitments.slice(0, 10).map((x) => (
                    <li key={x.id} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                      <span><b>{formatTaka(x.amount)}</b> by {formatDateBD(x.date)} · {x.invoice}</span>
                      <span className={x.status === "LOCKED" && x.date < todayISO ? "font-semibold text-[#7a5500]" : "text-vault-muted"}>{x.status === "LOCKED" && x.date < todayISO ? "Date passed — not paid" : PROMISE_STATE[x.status] ?? x.status}</span>
                    </li>))}
                </ul>
              )}
              <div className="mt-4">
                <OurCommitments shopId={p.shop.id} rows={ours.map((c) => ({ ...c, created_at: String(c.created_at), closed_at: c.closed_at ? String(c.closed_at) : null }))}
                  invoices={p.invoices.filter((i) => i.remaining > 0).map((i) => ({ id: i.id, number: i.number }))}
                  users={users.filter((u) => u.active === 1 && u.role !== "sr").map((u) => ({ id: u.id, username: u.username }))} />
              </div>
            </Section>

            <Section id="disputes" title="Disputes" aside={rec.disputes.some((d) => d.status === "OPEN") ? <a className="text-sm text-vault-gold hover:text-vault-goldsoft" href="/dashboard/disputes">Open the dispute cases →</a> : null}>
              {rec.disputes.length === 0 ? empty("No disputes.") : (
                <ul className="divide-y divide-hairline rounded-md border border-hairline bg-vault-panel text-sm">
                  {rec.disputes.map((d) => (
                    <li key={d.id} className="px-3 py-2">
                      <p><b>{d.reference}</b> · {d.invoice} · {d.amount ? `${formatTaka(d.amount)} disputed of ${formatTaka(d.remaining)} still outstanding` : `whole remaining ${formatTaka(d.remaining)} disputed`} · <span className={d.status === "OPEN" ? "font-semibold text-[#a1261b]" : "text-vault-muted"}>{d.status === "OPEN" ? "Open — not chased" : `Decided: ${DISPUTE_OUTCOME[d.outcome ?? ""] ?? "resolved"}`}</span></p>
                      {d.reason && <p className="text-vault-muted">Retailer said: “{d.reason}”</p>}
                      {d.decision && <p className="mt-0.5">Decision{d.decidedAt ? ` (${formatDateBD(d.decidedAt.slice(0, 10))})` : ""}: {decisionTextWithoutOutcome(d.decision)}</p>}
                    </li>))}
                </ul>
              )}
            </Section>

            <Section id="payments" title="Payments">
              {rec.payments.length === 0 ? empty("No payments recorded.") : (
                <ul className="divide-y divide-hairline rounded-md border border-hairline bg-vault-panel text-sm">
                  {rec.payments.slice(0, 20).map((x) => (
                    <li key={x.id} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                      <span><b className="font-mono">{formatTaka(x.amount)}</b> · {x.source === "CASH" ? "Cash" : x.source === "BKASH" ? "bKash" : x.source.toLowerCase()}{x.invoice ? ` · ${x.invoice}` : " · not yet matched to a bill"} <span className="text-vault-muted">· {when(x.at)}</span></span>
                      <span className={PAY_STATE[x.state][1]}>{PAY_STATE[x.state][0]}</span>
                    </li>))}
                </ul>
              )}
            </Section>

            <Section id="follow-ups" title="Follow-up history">
              {rec.followUps.length === 0 ? empty("No follow-up recorded yet.") : (
                <ul className="divide-y divide-hairline rounded-md border border-hairline bg-vault-panel text-sm">
                  {rec.followUps.slice(0, 20).map((x) => (
                    <li key={x.id} className="px-3 py-2">
                      <p><b>{outcomeLabel(x.result)}</b> · {x.invoice} <span className="text-vault-muted">· {x.channel === "phone" ? (x.initiatedBy === "retailer" ? "retailer-initiated, as recorded by staff (not independently verified)" : "phone call") : x.channel === "visit" ? "shop visit" : x.channel === "in_person" ? (x.initiatedBy === "retailer" ? "retailer came to us, as recorded by staff (not independently verified)" : "in person") : "recorded"} by {x.by} · {when(x.at)}{x.reviewOn ? ` · next on ${formatDateBD(x.reviewOn)}` : ""}</span></p>
                      {x.note && <p className="text-vault-muted">{x.note}</p>}
                    </li>))}
                </ul>
              )}
            </Section>

            <Section id="timeline" title="Everything, newest first">
              <details className="text-sm"><summary className="cursor-pointer text-vault-gold">Show the full record ({p.timeline.length} {p.timeline.length === 1 ? "entry" : "entries"})</summary>
                <ol className="mt-3 space-y-2">{p.timeline.map((t, k) => (
                  <li key={k} className={`border-l-4 pl-3 ${STATE_CLS[t.state] ?? "border-hairline"}`}>
                    <p><span className="font-semibold">{t.title}</span> <span className="text-xs text-vault-muted">· {STATE_LABEL[t.state]} · {when(t.at)}</span></p>
                    <p className="text-vault-muted">{t.detail}</p>
                  </li>))}</ol>
              </details>
            </Section>
          </div>

          <aside className="order-2 grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4">
            <section aria-labelledby="money-h" className="rounded-md border border-hairline bg-vault-panel px-4 py-3">
              <h2 id="money-h" className="text-sm font-semibold">Money</h2>
              <dl className="mt-1 text-sm">
                {position.filter(([label, v]) => label === "Owed" || label === "Can be collected" || v !== 0).map(([label, v, help, muted]) => (
                  <div key={label} className={`grid grid-cols-[1fr_auto] gap-x-3 border-b border-hairline py-1.5 last:border-b-0 ${muted ? "text-vault-ink/75" : ""}`}>
                    <dt title={help}>{label}</dt>
                    <dd className="whitespace-nowrap text-right font-mono tabular-nums">{formatTaka(v)}</dd>
                  </div>
                ))}
              </dl>
            </section>
            <section id="contact" aria-labelledby="contact-h" className="scroll-mt-4 rounded-md border border-hairline bg-vault-panel px-4 py-3 text-sm">
              <h2 id="contact-h" className="font-semibold">Contact</h2>
              <dl className="mt-1 grid grid-cols-[7rem_1fr] gap-y-1">
                <dt className="text-vault-muted">Phone</dt><dd className="font-mono">{p.shop.phone || "—"}</dd>
                <dt className="text-vault-muted">Calls</dt><dd>{callsLabel}{c.granted_by && kind === "attested" ? ` (recorded by ${c.granted_by})` : ""}</dd>
                <dt className="text-vault-muted">Prefers</dt><dd>{p.shop.preferred_contact ? PREF[p.shop.preferred_contact] : "Not recorded"}{p.shop.contact_note ? ` — ${p.shop.contact_note}` : ""}</dd>
                <dt className="text-vault-muted">Weekly limit</dt><dd>{role === "admin" ? (p.shop.weekly_cap ? formatTaka(p.shop.weekly_cap) : "Not set") : "Set by the retailer — the figure is shown to the owner only"}</dd>
                <dt className="text-vault-muted">Credit limit</dt><dd>{p.shop.credit_limit === null ? "Not set" : formatTaka(p.shop.credit_limit)}</dd>
                <dt className="text-vault-muted">Since</dt><dd>{formatDateBD(p.shop.created_at.slice(0, 10))}</dd>
              </dl>
              <RetailerContact shopId={p.shop.id} name={p.shop.name} phone={p.shop.phone} preferred={p.shop.preferred_contact} note={p.shop.contact_note} role={role} permission={permission} />
            </section>
            <details className="rounded-md border border-hairline bg-vault-panel px-4 py-3 text-sm">
              <summary className="cursor-pointer font-semibold">Send the retailer their bill link</summary>
              <p className="mt-1 text-xs text-vault-muted">A private link, valid once for 24 hours. They see their bills, confirm or dispute, and answer proposals — no app or account needed.</p>
              <div className="mt-2"><RetailerLinkPanel shops={[{ id: p.shop.id, name: p.shop.name, phone: p.shop.phone }]} /></div>
            </details>
          </aside>
        </div>
      </div>
    </>
  );
}
