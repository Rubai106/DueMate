import { cardCls, Kicker, TopBar } from "../ui";
import { dashboardSession } from "../tenant";
import { getInvoiceEvidence, searchInvoicesForEvidence } from "@/lib/evidence-db";
import type { BalanceEffect } from "@/lib/evidence";
import { formatTaka } from "@/lib/format";
import { inputCls, ghostBtn } from "@/lib/ui";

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

type SP = Promise<Record<string, string | undefined>>;

export default async function EvidencePage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const { distributorId } = await dashboardSession();
  const q = (sp.q ?? "").trim().slice(0, 80);
  const invoiceNumber = (sp.invoice ?? "").trim().slice(0, 80);
  const result = invoiceNumber
    ? await getInvoiceEvidence(distributorId, invoiceNumber)
    : null;
  const matches = !result && q ? await searchInvoicesForEvidence(distributorId, q) : [];
  const s = result?.evidence.summary;
  const inv = result?.evidence.invoice;

  return (
    <>
      <TopBar section="evidence" />
      <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
        <section className={cardCls} aria-label="Find an invoice">
          <Kicker>Invoice evidence timeline</Kicker>
          <h2 className="mt-2 font-vault text-[1.15rem] font-semibold">
            Why is this amount still owed?
          </h2>
          <p className="mt-1 max-w-3xl text-sm text-vault-muted">
            Search an invoice number (or shop name) in your workspace. The timeline
            reads the original records — payments, credit notes, promises, disputes,
            confirmations, visits and contact events — and shows which ones moved
            the balance and which ones did not. Nothing here is a second ledger.
          </p>
          <form className="mt-4 flex flex-wrap items-end gap-3" method="get">
            <label className="min-w-[240px] flex-1 text-sm">
              Invoice number or shop
              <input
                name="q"
                defaultValue={q || invoiceNumber}
                placeholder="e.g. INV-218"
                className={inputCls + " mt-1"}
              />
            </label>
            <button className={ghostBtn} type="submit">Search</button>
            <a className="text-sm font-semibold text-vault-gold hover:text-vault-goldsoft" href="/dashboard/impact">
              Impact framework →
            </a>
          </form>
          {q && !invoiceNumber && (
            matches.length === 0 ? (
              <p className="mt-3 text-sm text-vault-muted">
                No invoice in your workspace matches “{q}”.
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                  <thead className="text-left text-xs text-vault-muted">
                    <tr><th className="py-2">Invoice</th><th>Shop</th><th>Due</th><th>Original</th><th>Verified</th><th>Credits</th><th>Still owed</th><th>Status</th></tr>
                  </thead>
                  <tbody>
                    {matches.map((m) => (
                      <tr key={m.id} className="border-t border-white/10">
                        <td className="py-2">
                          <a className="font-semibold text-vault-gold hover:text-vault-goldsoft"
                             href={`/dashboard/evidence?invoice=${encodeURIComponent(m.number)}`}>
                            {m.number}
                          </a>
                        </td>
                        <td>{m.shopName}</td><td>{m.dueDate}</td>
                        <td className="font-mono">{formatTaka(m.amount)}</td>
                        <td className="font-mono">{formatTaka(m.verifiedReceived)}</td>
                        <td className="font-mono">{formatTaka(m.creditedTotal)}</td>
                        <td className="font-mono font-semibold">{formatTaka(m.stillOwed)}</td>
                        <td>{m.status}{m.pendingCash > 0 ? <span className="block text-xs text-vault-muted">{formatTaka(m.pendingCash)} cash waiting check</span> : null}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}
          {invoiceNumber && !result && (
            <p className="mt-3 text-sm text-vault-muted">
              No invoice “{invoiceNumber}” in your workspace. Check the number, or
              search by shop name above.
            </p>
          )}
        </section>

        {result && s && inv && (
          <>
            <section className={cardCls + " mt-6"} aria-label="Balance explanation">
              <Kicker>{inv.number} · {inv.shopName} · due {inv.dueDate} · {inv.status}</Kicker>
              <h2 className="mt-2 font-vault text-[1.15rem] font-semibold">Balance explanation</h2>
              <p className="mt-2 text-sm">{s.explanation}</p>
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  ["Original", formatTaka(s.original)],
                  ["Verified received", formatTaka(s.verifiedReceived)],
                  ["Approved credit notes", formatTaka(s.approvedCredits)],
                  ["Still owed", formatTaka(s.stillOwed)],
                  ["Promised, not yet received", `${formatTaka(s.promisedOpen)} (${s.promisedOpenCount} open)`],
                  ["Promised in total", `${formatTaka(s.promisedTotal)} · kept ${s.keptPromises} · broken ${s.brokenPromises}`],
                  ["Pending cash / credits", `${formatTaka(s.pendingCash)} / ${formatTaka(s.pendingCredits)}`],
                  ["Reversed", `${formatTaka(s.reversedTotal)} (${s.reversedCount})`],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-xl border border-white/10 p-3">
                    <p className="font-mono text-[0.62rem] uppercase tracking-[0.14em] text-vault-muted">{label}</p>
                    <p className="mt-1 font-mono text-sm font-semibold">{value}</p>
                  </div>
                ))}
              </div>
              <ul className="mt-3 list-disc pl-5 text-sm text-vault-muted">
                {s.notCounted.map((line) => <li key={line}>{line}</li>)}
                {!s.creditsMatchRecorded && (
                  <li>
                    Cross-check: approved credit notes total {formatTaka(s.approvedCredits)} but the
                    invoice records credited_total {formatTaka(s.recordedCreditedTotal)} — investigate
                    before relying on either figure.
                  </li>
                )}
              </ul>
              {result.truncated && (
                <p className="mt-2 text-sm text-vault-muted">
                  This invoice has more records than one page of evidence shows; the
                  timeline below is truncated and the totals cover the records shown.
                </p>
              )}
            </section>

            <section className={cardCls + " mt-6"} aria-label="Evidence timeline">
              <Kicker>Timeline · oldest first</Kicker>
              <ol className="mt-4 space-y-0">
                {result.evidence.timeline.map((e) => (
                  <li key={e.key} className="relative border-l border-white/15 pb-5 pl-5 last:pb-0">
                    <span className="absolute -left-[5px] top-1.5 h-2.5 w-2.5 rounded-full bg-vault-gold" aria-hidden="true" />
                    <p className="font-mono text-[0.65rem] uppercase tracking-[0.12em] text-vault-muted">
                      {e.at.slice(0, 10)} · {e.source} · {EFFECT_LABEL[e.effect]}
                      {e.balanceAfter !== null && <> · owed after: {formatTaka(e.balanceAfter)}</>}
                    </p>
                    <h3 className="mt-1 text-sm font-semibold">{e.title}</h3>
                    <p className="mt-0.5 max-w-3xl text-sm text-vault-muted">{e.detail}</p>
                  </li>
                ))}
              </ol>
            </section>
          </>
        )}
      </div>
    </>
  );
}
