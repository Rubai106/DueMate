import { TopBar } from "../ui";
import { ActionLink, Chip, Disclosure, Facts, Page, PageHeader, secondaryBtn, type Tone } from "../kit";
import PickLink from "../PickLink";
import BillStory from "./BillStory";
import { statusLabel } from "@/lib/dispute-labels";
import { dashboardSession } from "../tenant";
import { getInvoiceEvidence, searchInvoicesForEvidence } from "@/lib/evidence-db";
import type { BalanceEffect } from "@/lib/evidence";
import { formatTaka } from "@/lib/format";
import { formatDateBD, dhakaDateOf } from "@/lib/dates";
import { inputCls } from "@/lib/ui";
import { listRecentInvoices, listShops } from "@/lib/db";
import { latestChangedBill } from "@/lib/latest-bill";
import { canViewOfficeReports } from "@/lib/roles";
import { shopRecords } from "@/lib/shop-profile";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Invoice Resolution Evidence Timeline: one invoice, every canonical
// record behind its balance, in order. Read-only — this page explains
// the ledger, it never writes to it. Search is scoped to the signed-in
// workspace; another workspace's invoice number finds nothing here.

const EFFECT_LABEL: Record<BalanceEffect, string> = {
  original: "Original amount",
  reduces: "Reduces amount owed",
  restores: "Restores amount owed",
  pending: "Pending — not subtracted",
  none: "No balance change",
};

const EFFECT_TONE: Record<BalanceEffect, Tone> = { original: "muted", reduces: "ok", restores: "stop", pending: "warn", none: "muted" };
/** Records that change nothing still mean something: blue for what was agreed,
 *  red for a problem. */
const QUIET_TONE: Partial<Record<string, Tone>> = { promise: "info", confirmation: "info", dispute: "stop" };
/** The evidence text is built with ISO dates; people read 22 Dec 2026. */
const natural = (text: string) => text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => formatDateBD(d)).replace(/\bstatus ([A-Z_]{4,})\b/g, (_, code: string) => statusLabel(code).toLowerCase()).replace(/([^.])\.\.(?=\s|$)/g, "$1.");

type SP = Promise<Record<string, string | undefined>>;

export default async function EvidencePage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const { distributorId, role } = await dashboardSession();
  if (!canViewOfficeReports(role)) return (<><TopBar section="evidence" hideTitle /><Page><PageHeader title="History of a bill" sub="Only the owner or an accountant can open History of a bill." /></Page></>);
  const q = (sp.q ?? "").trim().slice(0, 80);
  const invoiceNumber = (sp.invoice ?? "").trim().slice(0, 80);
  // The list beside the story: what was searched for, or the newest bills —
  // newest first by creation (v0.27.2).
  const matches = q ? await searchInvoicesForEvidence(distributorId, q) : [];
  const newest = q ? [] : await listRecentInvoices(distributorId, 12);
  const shopName = newest.length ? new Map((await listShops(distributorId)).map((sh) => [sh.id, sh.name])) : new Map<number, string>();
  const bills = q ? matches.map((m) => ({ number: m.number, shopName: m.shopName, status: m.status, amount: m.amount, paid: m.verifiedReceived, owed: Math.max(0, m.stillOwed) }))
    : newest.map((i) => ({ number: i.number, shopName: shopName.get(i.shop_id) ?? "", status: i.status, amount: Number(i.amount), paid: Number(i.allocated_total ?? 0),
      owed: Math.max(0, Number(i.accounting_remainder ?? i.collectible ?? i.amount) - Number(i.written_off ?? 0)) }));
  // With nothing chosen, open the first match, or the bill that changed last.
  const chosen = invoiceNumber || (q ? bills[0]?.number : bills.length ? (await latestChangedBill(distributorId)) ?? bills[0].number : null) || "";
  const result = chosen ? await getInvoiceEvidence(distributorId, chosen) : null;
  const s = result?.evidence.summary;
  // v0.26.0: confirmed cash for this shop that is not on any bill yet —
  // shown beside the invoice so it is never missing from the picture.
  const unallocated = result?.evidence.invoice.shopId ? (await shopRecords(distributorId, result.evidence.invoice.shopId)).unallocated : [];
  const inv = result?.evidence.invoice;
  const nothing = !q && !invoiceNumber && bills.length === 0;

  const statusChip = (code: string) => <Chip tone={code === "SETTLED" ? "ok" : code === "OPEN" ? "muted" : code === "DISPUTED" ? "stop" : "warn"}>{statusLabel(code)}</Chip>;
  const waits: [string, string][] = s ? [
    ...(s.pendingCash > 0 ? [["Cash waiting for a check", formatTaka(s.pendingCash)] as [string, string]] : []),
    ...(s.pendingCredits > 0 ? [["Credit notes waiting", formatTaka(s.pendingCredits)] as [string, string]] : []),
    ...(s.promisedOpen > 0 ? [["Promised, not received", formatTaka(s.promisedOpen)] as [string, string]] : []),
  ] : [];

  return (
    <>
      <TopBar section="evidence" hideTitle />
      <Page>
        <PageHeader title="History of a bill" sub="Every payment, credit note, promise and dispute behind one bill." />
        {nothing ? (
          <section className="mt-8 max-w-xl" aria-label="No invoices yet">
            <h2 className="text-lg font-bold">No invoices yet</h2>
            <p className="mt-1 text-[0.95rem] leading-relaxed text-vault-muted">Once a shop and an invoice exist, every payment, promise and dispute behind the balance shows here as one timeline.</p>
            <p className="mt-4"><ActionLink primary href="/dashboard/add-records">Add records</ActionLink></p>
          </section>
        ) : (
        <div className="mt-6 grid grid-cols-[minmax(0,1fr)] items-start gap-x-10 gap-y-6 lg:grid-cols-[18.5rem_minmax(0,1fr)]">
          {/* On a phone the list is the page until a bill is chosen; then the
              story is the page, with one link back. */}
          <section aria-labelledby="bills-h" className={`min-w-0 lg:border-r lg:border-hairline lg:pr-6 ${invoiceNumber && result ? "max-lg:hidden" : ""}`}>
            <h2 id="bills-h" className="mb-3 text-[1.05rem] font-bold">{q ? `Bills matching “${q}”` : "Newest bills"}</h2>
            <form method="get" role="search" className="flex gap-2">
              <input type="search" name="q" defaultValue={q} aria-label="Invoice number or shop" placeholder="Bill number or shop" className={`${inputCls} min-w-0 flex-1`} />
              <button className={secondaryBtn} type="submit">Search</button>
            </form>
            {q && <a className="inline-flex min-h-11 items-center text-sm font-semibold text-vault-gold hover:text-vault-goldsoft" href="/dashboard/evidence">Show the newest bills</a>}
            {bills.length === 0 ? <p role="status" className="py-3 text-[0.95rem] text-vault-muted">No invoice in your workspace matches “{q}”.</p> : (
              <ul className="-mx-3 mt-3">
                {bills.map((b) => {
                  const on = b.number === inv?.number, part = b.amount > 0 ? Math.min(1, b.paid / b.amount) : 0;
                  return (
                    <li key={b.number}><PickLink href={`/dashboard/evidence?${q ? `q=${encodeURIComponent(q)}&` : ""}invoice=${encodeURIComponent(b.number)}`} aria-current={on ? "true" : undefined}
                      className={`block rounded-xl px-3 py-2.5 transition-colors hover:bg-[#f3f7f5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold ${on ? "lg:bg-accent-soft" : ""}`}>
                      <span className="flex items-baseline justify-between gap-3"><span className={`min-w-0 truncate ${on ? "font-bold" : "font-semibold"}`}>{b.shopName}</span><span className={`whitespace-nowrap font-mono text-[0.95rem] tabular-nums ${b.owed > 0 ? "font-semibold" : "text-vault-muted"}`}>{b.owed > 0 ? formatTaka(b.owed) : "Settled"}</span></span>
                      <span className="mt-0.5 flex items-center gap-3 text-sm text-vault-muted"><span className="shrink-0">{b.number}</span>
                        <span aria-hidden="true" className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#e2e9e5]"><span className="block h-full bg-[#0b7a54]" style={{ width: `${part * 100}%` }} /></span>
                        <span className="shrink-0">{b.owed > 0 ? `of ${formatTaka(b.amount)}` : formatTaka(b.amount)}</span></span>
                      {b.status !== "OPEN" && b.status !== "SETTLED" && <span className="block text-sm font-medium text-[#8e2318]">{statusLabel(b.status)}</span>}
                    </PickLink></li>
                  );
                })}
              </ul>
            )}
          </section>

          {invoiceNumber && !result && (
            <p role="status" className="text-[0.95rem] text-vault-muted">No invoice “{invoiceNumber}” in your workspace. Check the number, or search by shop name.</p>
          )}
          {result && s && inv && (
          <article aria-labelledby="bill-h" className={`min-w-0 ${invoiceNumber ? "" : "max-lg:hidden"}`}>
            <a className="mb-2 inline-flex min-h-11 items-center gap-1.5 text-[0.95rem] font-semibold text-vault-gold lg:hidden" href={`/dashboard/evidence${q ? `?q=${encodeURIComponent(q)}` : ""}`}><span aria-hidden="true">‹</span>All bills</a>
            {!invoiceNumber && !q && <p className="text-sm text-vault-muted">Changed last</p>}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2 id="bill-h" className="text-[1.3rem] font-bold tracking-[-0.02em]">{inv.shopId ? <a className="hover:text-vault-gold" href={`/dashboard/shops/${inv.shopId}`}>{inv.shopName}</a> : inv.shopName} · {inv.number}</h2>
              {statusChip(inv.status)}
            </div>
            <p className="mt-0.5 text-[0.95rem] text-vault-muted">Due {formatDateBD(String(inv.dueDate).slice(0, 10))}{inv.originalDueDate && inv.originalDueDate !== inv.dueDate ? ` (moved from ${formatDateBD(String(inv.originalDueDate).slice(0, 10))} because the delivery was late)` : ""}</p>
            {s.anomalies.length > 0 && (
              <div role="alert" className="mt-3 rounded-lg border border-[#f0c1ba] bg-[#fdf1ef] px-4 py-3 text-sm text-[#7c1f15]">
                <p className="font-semibold">Needs review — these records do not add up. Nothing was changed automatically.</p>
                <ul className="mt-1 list-disc pl-5">{s.anomalies.map((a) => <li key={a}>{a}</li>)}</ul>
                <a className="mt-1 inline-flex min-h-11 items-center font-semibold text-[#7c1f15]" href="/dashboard/settlement#verify">Open Payments to review →</a>
              </div>
            )}

            <h3 className="mt-6 text-[1.05rem] font-bold">{s.stillOwed > 0 ? "Why is this amount still owed?" : "How was this bill settled?"}</h3>
            <dl className="mt-3 flex flex-wrap items-stretch gap-y-3 rounded-2xl border border-hairline">
              {([["", "Bill", s.original, ""], ["−", "Money received", s.verifiedReceived, "text-[#0a6646]"], ["−", "Credit notes", s.approvedCredits, ""], ...(s.writtenOff > 0 ? [["−", "Written off", s.writtenOff, ""] as const] : []), ["=", "Still owed", s.stillOwed, "last"]] as const).map(([sign, name, v, look]) => (
                <div key={name} className={`flex min-w-[8.5rem] flex-1 flex-col-reverse justify-end px-4 py-3.5 ${look === "last" ? "rounded-2xl bg-[#f3f7f5]" : ""}`}>
                  <dt className="text-sm text-vault-muted">{name}</dt>
                  <dd className={`whitespace-nowrap font-mono text-[1.2rem] font-bold tabular-nums tracking-[-0.02em] ${v === 0 && look !== "last" ? "text-vault-muted" : look !== "last" ? look : ""}`}>{sign && <span className="mr-1.5 font-normal text-vault-muted">{sign}</span>}{formatTaka(v)}</dd>
                </div>
              ))}
            </dl>
            {inv.status !== "OPEN" && s.stillOwed > 0 && <p className="mt-2 text-[0.95rem] text-[#8e2318]">Nobody asks for this money until it is sorted out. {inv.status === "DISPUTED" && <a className="inline-flex min-h-11 items-center font-semibold text-vault-gold hover:text-vault-goldsoft" href="/dashboard/disputes">Open the case</a>}</p>}
            {waits.length > 0 && <p className="mt-3 flex flex-wrap gap-2"><span className="self-center text-sm text-vault-muted">Not subtracted yet:</span>{waits.map(([name, v]) => <Chip key={name} tone={name.startsWith("Promised") ? "info" : "warn"}>{name} {v}</Chip>)}</p>}
            {!s.creditsMatchRecorded && (
              <p role="alert" className="mt-3 text-sm font-semibold text-[#7c1f15]">
                Cross-check: approved credit notes total {formatTaka(s.approvedCredits)} but the
                invoice records {formatTaka(s.recordedCreditedTotal)} in credits — investigate
                before relying on either figure.
              </p>
            )}
            {unallocated.length > 0 && (
              <p className="mt-3 rounded-xl border border-[#ecd894] bg-[#fdf6e2] px-4 py-3 text-sm text-[#5c4200]">
                {inv.shopName} also has <b>{formatTaka(unallocated.reduce((t, u) => t + u.unallocated, 0))}</b> of confirmed cash not yet applied to any bill.
                It is not counted on this invoice until the owner assigns it. <a className="inline-flex min-h-11 items-center font-semibold" href={`/dashboard/settlement?cash=${unallocated[0].id}`}>Assign it →</a>
              </p>
            )}

            {result.truncated && (
              <p className="mt-3 text-sm text-vault-muted">This invoice has more records than one page shows; the timeline is cut short and the totals cover the records shown.</p>
            )}
            <BillStory key={inv.id} original={s.original} events={result.evidence.timeline.map((e) => ({
              key: e.key, date: formatDateBD(dhakaDateOf(e.at)), title: natural(e.title), detail: natural(e.detail), effect: EFFECT_LABEL[e.effect],
              tone: e.effect === "none" ? QUIET_TONE[e.kind] ?? "muted" : e.kind === "adjustment" && e.effect === "reduces" ? "muted" : EFFECT_TONE[e.effect],
              moves: ["original", "reduces", "restores"].includes(e.effect), pending: e.effect === "pending", issued: e.effect === "original", amount: e.amount, after: e.balanceAfter,
            }))} />

            <Disclosure summary="What counts, and what does not" className="mt-4 border-t border-hairline pt-3">
              <ul className="list-disc space-y-1 pl-5">
                <li>Promised is not received. A promise counts only once the money is verified.</li>
                <li>Confirmed is not paid. The retailer agreed the amount; the balance does not move.</li>
                <li>A dispute pauses the whole bill. No part of it is asked for until a person decides.</li>
                {s.notCounted.map((line) => <li key={line}>{line}</li>)}
              </ul>
              <div className="max-w-md pt-2"><Facts rows={[["Promised in total", formatTaka(s.promisedTotal)], ["Promises kept", s.keptPromises], ["Promises broken", s.brokenPromises], ["Reversed", `${formatTaka(s.reversedTotal)} (${s.reversedCount})`]]} /></div>
              <p>{s.explanation.replace(inv.status, statusLabel(inv.status))}</p>
              <p>Everything here is read from the original records, oldest first. It is never a second ledger.</p>
            </Disclosure>
          </article>
          )}
        </div>
        )}
      </Page>
    </>
  );
}
