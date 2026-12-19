import { recentEvidence } from "@/lib/db";
import { netFace } from "@/lib/db";
import { headers } from "next/headers";
import { listShops, listInvoices, listPromises, getShopRule, listReceipts, paidTotalForInvoice, listInstalmentPlans, getDeliveryForPromise } from "@/lib/db";
import { evidenceSummary } from "@/lib/delivery-evidence";
import PromisePanel from "../../PromisePanel";
import ProposalList from "../../ProposalList";
import { listProposals, listDistributorCommitments, DISTRIBUTOR_COMMITMENT_KINDS } from "@/lib/commitments";
import InstalmentPlanLock from "../../InstalmentPlanLock";
import CopyHashButton from "./CopyHashButton";
import { resolveAppBaseUrl } from "@/lib/urls";
import QRCode from "qrcode";
import { cardCls, Kicker, SectionHeading, TopBar } from "../ui";
import { dashboardDistributorId } from "../tenant";
import { inputCls } from "@/lib/ui";
import { formatDateBD, dhakaTodayISO, isPromiseExpired } from "@/lib/dates";
import { formatTaka } from "@/lib/format";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Promises (v0.11.11): this page shows only PromiseProof — the lock
// panel and the receipt — nothing else.
// v0.22.0 (performance): the lock picker carries at most 500 open
// invoices — most overdue first, or the matches for ?q= — instead of
// every open invoice (48,000 at 50k invoices).
const LOCK_PICKER_LIMIT = 500;
export default async function PromisesPage({ searchParams }: { searchParams?: Promise<{ q?: string }> }) {
  const pickerQuery = ((await searchParams)?.q ?? "").trim().toLowerCase().slice(0, 80);
  // v0.11.16, tenant isolation (review P0): this distributor's rows
  // only — including the receipt, so another distributor's latest
  // PromiseProof never renders here.
  const distributorId = await dashboardDistributorId();
  const evidence = await recentEvidence(distributorId);
  const shops = await listShops(distributorId);
  const invoices = await listInvoices(distributorId);
  const promises = await listPromises(distributorId);
  // v0.17.0, F-01: the Dhaka date, so an expired promise reads
  // expired on this page even before the startup job persists it.
  const todayISO = dhakaTodayISO();

  // The Lock panel never receives the cap or the locked total — the server
  // checks those privately and answers only yes or no, plus other ways
  // to pay that fit.
  const shopNameById = new Map(shops.map((s) => [s.id, s.name]));
  const lockMatching = invoices
    .filter((i) => i.status === "OPEN")
    .filter((i) => !pickerQuery || i.number.toLowerCase().includes(pickerQuery) || (shopNameById.get(i.shop_id) ?? "").toLowerCase().includes(pickerQuery))
    .sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)) || a.id - b.id);
  const lockOptions = lockMatching.slice(0, LOCK_PICKER_LIMIT).map((i) => ({
    invoiceId: i.id,
    number: i.number,
    shopName: shopNameById.get(i.shop_id) ?? "",
  }));

  const lockedPromises = await Promise.all(promises
    // v0.17.0, F-01: an expired promise is not locked — it reads in
    // the broken history below, not here, and the panel cannot close
    // it (a paid-late promise closes through settlement, as KEPT).
    .filter((p) => p.status === "LOCKED" && !isPromiseExpired(p.status, p.promised_date, todayISO))
    .map(async (p) => {
      const rule = p.shop_id ? await getShopRule(p.shop_id) : { shiftPerLateDay: 1, maxShiftDays: 7 };
      // Outstanding balance (v0.11.16): what is still owed on this
      // invoice — the invoice amount minus matched payments — so the
      // page can show the exact promise against what is actually left.
      const invoice = invoices.find((i) => i.id === p.invoice_id);
      const outstanding = invoice ? Math.max(0, netFace(invoice) - await paidTotalForInvoice(invoice.id)) : p.amount;
      // Delivery evidence (v0.15.0, Batch 4, audit J-P1-11): the
      // latest delivery for this promise, so the Two-Way Promise's
      // fairness claim can be shown on the promise itself — its
      // structured note, its photo reference, or the honest flag that
      // nothing was recorded. No delivery yet means no evidence line.
      const delivery = await getDeliveryForPromise(p.id);
      const summary = delivery ? evidenceSummary(delivery) : null;
      return {
        id: p.id,
        label: `${p.shop_name} · ${p.invoice_number} · ${formatTaka(p.amount)}`,
        promisedDate: p.promised_date,
        originalPromisedDate: p.original_promised_date ?? null,
        deliveryLateDays: p.delivery_late_days,
        ruleShiftPerLateDay: rule.shiftPerLateDay,
        ruleMaxShiftDays: rule.maxShiftDays,
        amount: p.amount,
        outstanding,
        invoiceNumber: p.invoice_number ?? invoice?.number ?? "",
        shopName: p.shop_name ?? "",
        deliveryId: delivery?.id ?? null,
        deliveryEvidenceText: summary?.text ?? "",
        deliveryHasPhoto: summary?.hasPhoto ?? false,
        deliveryHasEvidence: summary !== null && summary.kind !== "none",
      };
    }));

  const receipts = await listReceipts(distributorId);
  // Broken promises — the history (v0.17.0, F-01): promises that did
  // not get kept. An expired promise (persisted BROKEN with
  // expired_at, or a still-LOCKED row whose date has passed) reads
  // "Expired — date passed, unpaid"; a manually broken one reads
  // "Broken". Expired counts as broken for queue trust, and
  // re-locking is allowed — the one-active-promise rule only blocks
  // LOCKED.
  const brokenPromises = promises.filter(
    (p) => p.status === "BROKEN" || isPromiseExpired(p.status, p.promised_date, todayISO)
  );
  const receipt = receipts[0];
  // Instalment plans (v0.14.0, Batch 3, audit J-P1-02): the full
  // schedule a retailer picked, stored when the first instalment
  // locked. Only the LOCKED row is a promise — the TO_ARRANGE rows
  // are a plan, labelled as such, never as locked promises.
  const plans = await listInstalmentPlans(distributorId);
  const planGroups = new Map<number, typeof plans>();
  for (const p of plans) {
    const arr = planGroups.get(p.invoice_id) ?? [];
    arr.push(p);
    planGroups.set(p.invoice_id, arr);
  }
  const planStatusLabel: Record<string, string> = {
    TO_ARRANGE: "To arrange — not locked, not promised yet",
    LOCKED: "Locked",
    KEPT: "Kept ✓",
    BROKEN: "Broken",
    CLOSED: "Closed — invoice settled",
  };
  // QR for the latest receipt: an inline SVG generated server-side with the
  // `qrcode` package — no external service, no image host. It encodes the
  // public verify URL for this receipt. NEXT_PUBLIC_APP_URL wins when set;
  // otherwise the base comes from this request's own host + protocol, so
  // the QR is an absolute URL on any deployed host (v0.10.0, item E).
  const hdrs = await headers();
  const appBase = resolveAppBaseUrl({
    envUrl: process.env.NEXT_PUBLIC_APP_URL,
    host: hdrs.get("host"),
    forwardedProto: hdrs.get("x-forwarded-proto"),
  });
  const verifyUrl = receipt
    ? `${appBase}/receipts/verify?code=${receipt.code}`
    : "";
  const receiptQr = verifyUrl
    ? await QRCode.toString(verifyUrl, { type: "svg", margin: 1 }).catch(() => "")
    : "";

  // v0.24.0 — both sides of the agreement on one page.
  const [awaiting, ourOpen] = await Promise.all([
    listProposals(distributorId, { open: true, limit: 100 }),
    listDistributorCommitments(distributorId, { open: true, limit: 100 }),
  ]);
  return (
    <>
      <TopBar section="promises" />

      <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
        {/* PROMISEPROOF — panel and receipt side by side on wide
            screens (v0.11.11, review item 18): the receipt used to sit
            in a narrow centred column with a large empty area beside
            it. It stacks below the panel on narrow screens. */}
        <section className={cardCls} aria-labelledby="lifecycle-h">
          <Kicker>Commitment lifecycle</Kicker>
          <h2 id="lifecycle-h" className="mt-1 font-vault text-[1.05rem] font-semibold">Discussion → proposal → retailer confirms → commitment → kept or missed</h2>
          <p className="mt-1 max-w-3xl text-sm text-vault-muted">Staff record what was discussed or proposed. Only the retailer turns a proposal into a commitment — on their own bill link, or by reading it back in person. A commitment is never a payment.</p>
          <h3 className="mt-3 font-semibold">Waiting for the retailer · {awaiting.length}</h3>
          <ProposalList rows={awaiting.map((p) => ({ id: p.id, shopId: p.shop_id, shopName: p.shop_name, invoiceNumber: p.invoice_number, amount: Number(p.amount),
            date: p.promised_date, proposedBy: p.proposed_by, retailerSaidYes: p.retailer_said_yes, channel: p.channel, recordedBy: p.recorded_by_name, createdAt: new Date(p.created_at).toISOString() }))} />
          <h3 className="mt-4 font-semibold">Our open commitments to retailers · {ourOpen.length}</h3>
          {ourOpen.length === 0 ? <p className="mt-1 text-sm text-vault-muted">None open. Record them on a retailer&apos;s profile.</p> : (
            <ul className="mt-1 divide-y divide-hairline text-sm">{ourOpen.map((c) => (
              <li key={c.id} className="py-2"><a className="font-semibold text-vault-gold" href={`/dashboard/shops/${c.shop_id}#our-commitments`}>{c.shop_name}</a> · {DISTRIBUTOR_COMMITMENT_KINDS[c.kind as keyof typeof DISTRIBUTOR_COMMITMENT_KINDS] ?? c.kind} — {c.description}
                <span className={`block text-xs ${c.overdue ? "font-semibold text-[#b3261e]" : "text-vault-muted"}`}>{c.overdue ? `Overdue since ${c.due_date}` : `Due ${c.due_date}`}{c.assigned_name ? ` · ${c.assigned_name}` : " · unassigned"}</span></li>))}</ul>
          )}
        </section>

        <section className="mt-8">
          <Kicker>PromiseProof</Kicker>
          <SectionHeading>A promise you can prove.</SectionHeading>
          {/* How the Lock works, without revealing anyone else's
              numbers (v0.11.16): the retailer sets one weekly limit
              for how much can be promised to them in a week, shared
              across every distributor they deal with. This screen
              shows only your own invoices and your own promises —
              never the limit itself, never what other distributors
              have promised, never how much room is left. A blocked
              promise answers only yes or no, plus other ways to pay
              that fit your invoice. */}
          <p className="mt-4 max-w-2xl text-[0.9rem] leading-relaxed text-vault-muted">
            The retailer sets one weekly limit on how much can be promised to them in a week,
            shared across every distributor they deal with. You see only your own invoices and
            your own promises here — never the limit, never another distributor&apos;s promises,
            and never how much room is left. If a promise is blocked, the answer is just yes
            or no, plus other ways to pay that fit.
          </p>
          <div className="mt-6 grid gap-4">
            {(lockMatching.length > LOCK_PICKER_LIMIT || pickerQuery) && (
              <form method="get" className="flex flex-wrap items-end gap-2 text-sm">
                <label>Find an open invoice (number or shop)
                  <input name="q" defaultValue={pickerQuery} className={inputCls + " mt-1"} />
                </label>
                <button className="rounded-lg border border-hairline px-3 py-2" type="submit">Search</button>
                <span className="text-xs text-vault-muted">
                  {lockMatching.length > LOCK_PICKER_LIMIT ? `The picker holds the ${LOCK_PICKER_LIMIT} most overdue of ${lockMatching.length} matching open invoices.` : `${lockMatching.length} matching open invoices.`}
                </span>
              </form>
            )}
            <PromisePanel lockOptions={lockOptions} lockedPromises={lockedPromises} />
          {receipt && (
            <div className="w-full max-w-xl rounded-[14px] border border-hairline bg-[#f6f1e5] p-6 text-left text-[#1c1a15]">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <b className="font-vault text-xl font-bold">PromiseProof Receipt</b>
                  <p className="mt-0.5 font-mono text-[11px] uppercase tracking-[0.18em] text-[#1c1a15]/55">
                    Voluntary · positive only · no score
                  </p>
                </div>
                <span className="grid h-14 w-14 shrink-0 rotate-6 place-items-center rounded-full border-[3px] border-emerald-700 text-center font-mono text-[9px] font-bold uppercase leading-tight text-emerald-700">
                  Promise<br />kept ✓
                </span>
              </div>
              <div className="mt-4 space-y-1.5 border-t border-dashed border-[#1c1a15]/25 pt-4 font-mono text-[13px]">
                <p className="flex justify-between"><span className="text-[#1c1a15]/55">Receipt</span><b>#{receipt.code}</b></p>
                <p className="flex justify-between"><span className="text-[#1c1a15]/55">Shop</span><b>{receipt.shop_name}</b></p>
                <p className="flex justify-between"><span className="text-[#1c1a15]/55">Invoice</span><b>{receipt.invoice_number}</b></p>
                <p className="flex justify-between"><span className="text-[#1c1a15]/55">Amount</span><b>{formatTaka(receipt.amount)}</b></p>
                <p className="flex justify-between"><span className="text-[#1c1a15]/55">Promised</span><b>{formatDateBD(receipt.promised_date)}</b></p>
                <p className="flex justify-between"><span className="text-[#1c1a15]/55">Status</span><b className="text-emerald-700">KEPT ✓</b></p>
                {receipt.hash && (
                  <>
                    {/* The hash IS SHA-256 (v0.11.11, review item 21) —
                        the old "(legacy)" label only said how it was
                        minted, and it read like a weaker algorithm.
                        Shown in full, with a copy button. */}
                    <p className="flex justify-between"><span className="text-[#1c1a15]/55">Hash</span><b>{receipt.hashKind === "hmac" ? "HMAC-SHA256" : "SHA-256"}</b></p>
                    <p className="break-all text-[11px] leading-relaxed text-[#1c1a15]/70">{receipt.hash}</p>
                    <CopyHashButton hash={receipt.hash} />
                  </>
                )}
              </div>
              <div className="mt-3 text-center">
                <a
                  href={`/receipts/verify?code=${receipt.code}`}
                  className="inline-flex min-h-[42px] items-center rounded-[10px] bg-accent px-4 py-2.5 text-[0.85rem] font-bold text-white transition-colors hover:bg-accent-deep"
                >
                  Check this receipt — anyone can verify it
                </a>
              </div>
              {receiptQr && (
                <div className="mt-4 flex flex-col items-center">
                  <div
                    className="h-28 w-28 overflow-hidden rounded bg-white p-1 [&>svg]:h-full [&>svg]:w-full"
                    dangerouslySetInnerHTML={{ __html: receiptQr }}
                  />
                  <p className="mt-2 font-mono text-[10px] text-[#1c1a15]/55">Scan to verify this receipt</p>
                </div>
              )}
            </div>
          )}
          </div>
        </section>

        {/* Locked promises — the exact promise against what is actually
            still owed (v0.11.16): the promise amount, the invoice's
            outstanding balance, and the promised date, per promise. */}
        <div className="mt-12 grid gap-4 lg:grid-cols-3 lg:items-start">
        <section aria-label="Locked promises" className={cardCls}>
          <Kicker>Locked promises</Kicker>
          <h2 className="mt-2 font-vault text-[1.05rem] font-semibold">What is promised, and what is still owed</h2>
          <p className="mt-1 text-sm leading-relaxed text-vault-muted">Next: when the date comes, confirm the payment in Settlement — a promise counts only once cash or bKash is verified.</p>
          {lockedPromises.length === 0 ? (
            <p className="mt-3 text-[0.9rem] leading-relaxed text-vault-muted">
              No locked promises yet — lock one above and it shows here with its amount, its date, and what is still owed on the invoice.
            </p>
          ) : (
            <div className="mt-4 space-y-2">
              {lockedPromises.map((p) => (
                <div key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-dashed border-hairline pt-3 text-sm">
                  <b>{p.shopName} · {p.invoiceNumber}</b>
                  <span>Promised <b>{formatTaka(p.amount)}</b></span>
                  <span>Still owed on the invoice <b>{formatTaka(p.outstanding)}</b></span>
                  <span>Promised for <b>{formatDateBD(p.promisedDate)}</b>{p.originalPromisedDate && p.originalPromisedDate !== p.promisedDate ? <span className="text-vault-muted"> (moved from {formatDateBD(p.originalPromisedDate)} because the delivery was late)</span> : null}</span>
                  {p.deliveryId !== null && (
                    p.deliveryHasEvidence ? (
                      <span className="text-vault-muted">
                        Delivery evidence: <b className="text-vault-ink">{p.deliveryEvidenceText || "Photo evidence"}</b>
                        {p.deliveryHasPhoto && (
                          <a href={`/api/deliveries/${p.deliveryId}/photo`} className="ml-2 font-semibold text-vault-gold hover:text-vault-goldsoft">
                            View photo →
                          </a>
                        )}
                      </span>
                    ) : (
                      <span className="font-semibold text-[#9a6a00]">No evidence recorded for this delivery</span>
                    )
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Broken promises — the history (v0.17.0, F-01): promises
            that did not get kept, including expired ones. An expired
            promise is shown distinctly — it counts as broken for
            queue trust, and a new promise can be locked in its
            place. A promise paid after its date closes through
            settlement as KEPT, not here. */}
        <section aria-label="Broken promises" className={cardCls}>
          <Kicker>Broken promises</Kicker>
          <h2 className="mt-2 font-vault text-[1.05rem] font-semibold">What did not get kept</h2>
          <p className="mt-1 text-sm leading-relaxed text-vault-muted">Next: expired promises return to the follow-up queue — lock a new promise above when the retailer is ready.</p>
          {brokenPromises.length === 0 ? (
            <p className="mt-3 text-[0.9rem] leading-relaxed text-vault-muted">
              No broken promises — every promise so far was kept, or is still locked.
            </p>
          ) : (
            <div className="mt-4 space-y-2">
              {brokenPromises.map((p) => (
                <div key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-dashed border-hairline pt-3 text-sm">
                  <b>{p.shop_name} · {p.invoice_number}</b>
                  <span><b>{formatTaka(p.amount)}</b></span>
                  <span>Promised for <b>{formatDateBD(p.promised_date)}</b>{p.original_promised_date && p.original_promised_date !== p.promised_date ? <span className="text-vault-muted"> (moved from {formatDateBD(p.original_promised_date)} because the delivery was late)</span> : null}</span>
                  <span className="font-semibold text-[#9a6a00]">
                    {(p.expired_at && p.expired_at !== "") || isPromiseExpired(p.status, p.promised_date, todayISO)
                      ? "Expired — date passed, unpaid"
                      : "Broken"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Receipt history (v0.14.0, Batch 3, audit J-P1-09): every
            kept promise's receipt, not just the latest — the latest
            stays the featured card above. One receipt is an anecdote;
            the list is the record. Each row carries the code, shop,
            invoice, amount, promised date, and a verify link anyone
            can open. */}
        <section aria-label="Receipt history" className={cardCls}>
          <Kicker>Receipt history</Kicker>
          <h2 className="mt-2 font-vault text-[1.05rem] font-semibold">Every kept promise, verifiable</h2>
          <p className="mt-1 text-sm leading-relaxed text-vault-muted">Next: share the verify link — anyone can check a kept promise without signing in.</p>
          {receipts.length === 0 ? (
            <p className="mt-3 text-[0.9rem] leading-relaxed text-vault-muted">
              No kept promises yet — keep one above and its receipt shows here with a link anyone can verify.
            </p>
          ) : (
            <div className="mt-4 space-y-2">
              {receipts.map((r) => (
                <div key={r.code} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-dashed border-hairline pt-3 text-sm">
                  <b>#{r.code}</b>
                  <span>{r.shop_name} · {r.invoice_number}</span>
                  <span><b>{formatTaka(r.amount)}</b></span>
                  <span>Promised for <b>{formatDateBD(r.promised_date)}</b></span>
                  <a href={`/receipts/verify?code=${r.code}`} className="font-semibold text-vault-gold hover:text-vault-goldsoft">
                    Verify →
                  </a>
                </div>
              ))}
            </div>
          )}
        </section>

        </div>

        <section className="mt-8" aria-label="Agreement and payment evidence">
          <h2 className="font-vault text-lg">Agreement and payment evidence</h2>
          {evidence.map(e=><p key={e.code} className="mt-2">{e.invoice_number} · {e.kind} · {formatTaka(e.amount)} · {e.provenance} · {e.environment} <a className="inline-flex min-h-11 items-center rounded-lg bg-accent px-3 text-sm font-semibold text-white" href={`/receipts/verify?code=${e.code}`}>{e.code}</a></p>)}
        </section>
        {/* Instalment plans (v0.14.0, Batch 3, audit J-P1-02): the
            full schedule, stored when the first instalment locked.
            Only the LOCKED row is a promise; the TO_ARRANGE rows
            are a plan to arrange, and the next one can be locked
            from here — through the same Lock check as the first. */}
        {planGroups.size > 0 && (
          <section aria-label="Instalment plans" className="mt-12">
            <Kicker>Instalment plans</Kicker>
            <h2 className="mt-2 font-vault text-[1.05rem] font-semibold">The rest of the plan, not just the first payment</h2>
            <div className="mt-4 space-y-5">
              {[...planGroups.entries()].map(([invoiceId, rows]) => {
                const first = rows[0];
                const total = rows.length;
                const invoice = invoices.find((i) => i.id === invoiceId);
                const hasLocked = promises.some((p) => p.invoice_id === invoiceId && p.status === "LOCKED" && !isPromiseExpired(p.status, p.promised_date, todayISO));
                const next = rows.find((r) => r.status === "TO_ARRANGE");
                return (
                  <div key={invoiceId} className="border-t border-dashed border-hairline pt-3">
                    <b className="text-sm">{first.shop_name} · {first.invoice_number} — plan of {total}</b>
                    <div className="mt-2 space-y-2">
                      {rows.map((r) => (
                        <div key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                          <span>{r.plan_index} of {total}</span>
                          <span><b>{formatTaka(r.amount)}</b></span>
                          <span>Due <b>{formatDateBD(r.due_date)}</b></span>
                          <span className="text-vault-muted">{planStatusLabel[r.status] ?? r.status}</span>
                          {next && r.id === next.id && invoice?.status === "OPEN" && !hasLocked && (
                            <InstalmentPlanLock invoiceId={invoiceId} amount={r.amount} dueDate={r.due_date} />
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </>
  );
}
