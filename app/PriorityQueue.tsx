"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import ConversationReview from "./ConversationReview";
import ConsentUnblockHint, { type ConsentBlockedState } from "./ConsentUnblock";
import PhoneCallButton, { type LatestCall } from "./PhoneCallButton";
import { matchesQuery } from "../lib/search-filter";
import { PHONE_WARNING } from "../lib/phones";
// v0.16.0, P2 batch, audit J-P2-03: the search input uses the
// shared atoms now (focus ring included); the sort pills and the
// clear-search button are 44px targets.
import { inputCls } from "@/lib/ui";
import { formatTaka } from "@/lib/format";

export interface QueueRow {
  shopId?:number; demoReview?:boolean; version?:number; today?:string; pending?:boolean; daysLate?:number; lastPromise?:string;
  review?:{result:string;date:string|null;recorded:string};
  shopName: string;
  number: string;
  amount: number;
  dueDate: string;
  score: number;
  reason: string;
  disputed: boolean;
  invoiceId: number;
  permission: boolean;
  // v0.15.1, Batch 4, audit J-P1-07 (honest labelling): how the
  // permission to call was granted, in plain words — staff-attested
  // or verified retailer consent. Rendered on the row, next to the
  // call button, so the grant and the call sit together.
  consentLabel: string;
  // Why calls are blocked for consent (never granted / withdrawn /
  // switched off / staff-only), or null when consent is in place (or
  // a demo grant). Drives the unblock hint under the consent line.
  consentBlockedState?: ConsentBlockedState | null;
  consentWithdrawnAt?: string | null;
  latestCall: LatestCall | null;
  // Instalment plan (v0.14.0, Batch 3, audit J-P1-02): the next
  // instalment still to arrange for this invoice, if the retailer
  // picked a plan — a plan, never a locked promise.
  nextInstalment: { amount: number; dueDate: string; index: number; total: number } | null;
  // v0.14.0, Batch 3, audit J-P1-14: the shop has no usable phone —
  // the row flags it instead of failing at call time, mid-queue.
  noUsablePhone: boolean;
  // Central collection-policy state for this row, computed
  // server-side: allowed/blocked, why, when to reconsider, and
  // whether a person must review it.
  policy?: { allowed: boolean; reason: string; reconsider: string; humanReview: boolean };
  // v0.24.0 — Call Companion context. The phone is passed only when it
  // is usable and contact has not been withdrawn; it feeds a tel: link
  // that opens the staff member's own dialler (DueMate cannot see the call).
  phone?: string | null;
  preferredContact?: string | null;
  openProposal?: { amount: number; date: string; retailerSaidYes: boolean } | null;
  disputeDecision?: string | null;
}

type Mode = "rule" | "amount" | "due";


// Design 1 "Vault Sidebar" queue (v0.11.8): flat rows under the mockup's
// .q-row shape — Manrope gold rank, name, mono reason pill, amount
// right. Disputed rows stay dimmed at the bottom: resolve first, no
// money ask. Sorting and the call button are unchanged.
export default function PriorityQueue({ rows, dispatchEnabled = false, sortMode = "rule", offset=0 }: { offset?:number; rows: QueueRow[]; dispatchEnabled?: boolean; sortMode?: Mode }) {
  // v0.21.3 (R3): ordering is computed on the server over the full
  // candidate set before the 100-row display limit; rows arrive in
  // final order. The pills only change the ?sort= parameter. Sorting
  // the rendered rows here (the old behaviour) meant "Biggest first"
  // could never show an invoice ranked below 100 by priority.
  const router = useRouter();
  const mode = sortMode;
  // The sort choice is remembered on this device (v0.11.11, review
  // item 11). When the URL carries no explicit choice, a remembered
  // non-default sort is applied once by navigating to it.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has("sort")) return;
    const saved = localStorage.getItem("duemate-queue-sort");
    if (saved === "amount" || saved === "due") {
      params.set("sort",saved);
      router.replace("/dashboard/queue?"+params, { scroll: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const setMode = (m: Mode) => {
    localStorage.setItem("duemate-queue-sort", m);
    const params=new URLSearchParams(window.location.search);
    params.set("sort",m);params.delete("page");
    router.replace("/dashboard/queue?"+params, {scroll:false});
  };
  const sorted = rows;
  // Search + filter (v0.14.0, Batch 3, audit J-P1-10): a plain
  // substring match on shop name and invoice number, applied AFTER
  // the sort — filtering never reorders the queue, and clearing the
  // filter restores the rule order exactly. The rank shown is the
  // row's place in the full queue, not in the filtered view, so a
  // filtered row never pretends to be rank 1.
  const [query, setQuery] = useState("");
  const visible = useMemo(
    () => sorted.filter((r) => matchesQuery(`${r.shopName} ${r.number}`, query)),
    [sorted, query]
  );
  const rankOf = (r: QueueRow) => {
    const si = sorted.indexOf(r);
    return offset + si + 1 - sorted.slice(0, si).filter((x) => x.disputed).length;
  };

  // Empty queue (design audit item 9): no sort pills or search over
  // zero rows — say so and give the next step instead.
  if (sorted.length === 0) {
    return (
      <div className="py-2">
        <p className="text-sm text-vault-muted">
          Nothing outstanding. Import a khata or add records and the queue
          fills in from there.
        </p>
        <p className="mt-4 flex flex-wrap gap-2.5">
          <a
            href="/dashboard/add-records"
            className="inline-flex min-h-[44px] items-center rounded-[10px] bg-vault-gold px-5 py-2.5 text-[0.9rem] font-bold text-white transition-colors hover:bg-vault-goldsoft"
          >
            Import a khata →
          </a>
          <a
            href="/dashboard/add-records"
            className="inline-flex min-h-[44px] items-center rounded-[10px] border border-vault-gold/50 px-5 py-2.5 text-[0.9rem] font-semibold text-vault-ink transition-colors hover:border-vault-gold"
          >
            Add Records
          </a>
        </p>
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {(
          [
            ["rule", "Recommended"],
            ["amount", "Biggest first"],
            ["due", "Due first"],
          ] as [Mode, string][]
        ).map(([m, label]) => (
          <button
            key={m}
            onClick={() => setMode(m)}
            className={`inline-flex min-h-[44px] items-center rounded-full px-4 py-1.5 text-xs font-semibold transition-colors ${
              mode === m
                ? "bg-vault-gold text-white"
                : "border border-hairline text-vault-muted hover:border-vault-gold"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs leading-relaxed text-vault-muted">
        Recommended — overdue and due-soon first, bigger amounts and shops
        that kept their promises ranked up. Biggest first sorts by amount
        only; Due first by due date only.
      </p>
      {rows.length>10 && <label className="mt-3 block">
        <span className="sr-only">Search shops or invoices</span>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter this page…"
          aria-label="Search shops or invoices"
          className={inputCls + " min-h-[44px]"}
        />
      </label>}
      {query.trim() !== "" && (
        <p className="mt-2 text-xs text-vault-muted" role="status">
          {visible.length === 0
            ? `No rows match “${query.trim()}”.`
            : `Showing ${visible.length} of ${sorted.length} rows.`}{" "}
          <button type="button" onClick={() => setQuery("")} className="inline-flex min-h-[44px] items-center px-1 font-semibold text-vault-gold hover:text-vault-goldsoft">
            Clear search
          </button>
        </p>
      )}
      <div className="mt-2 text-left">
        {visible.map((r) => (
          <div
            key={r.invoiceId}
            className={`flex flex-wrap items-start gap-3 border-b border-[rgba(169,178,204,0.1)] py-3 last:border-b-0 ${
              r.disputed ? "opacity-70" : ""
            }`}
          >
            <b className="w-6 shrink-0 pt-[2px] text-center font-vault text-[1.25rem] font-semibold leading-none text-vault-gold">
              {r.disputed ? "—" : rankOf(r)}
            </b>
            <div className="min-w-0 flex-1">
              <b className="block truncate text-[0.92rem] font-semibold text-vault-ink">{r.shopId ? <a href={`/dashboard/shops/${r.shopId}`} className="hover:text-vault-gold">{r.shopName}</a> : r.shopName}</b>
              <span
                className={`mt-1 inline-block rounded-full border border-hairline px-2 py-[3px] font-mono text-[0.62rem] leading-relaxed ${
                  r.disputed ? "text-[#b3261e]" : "text-vault-muted"
                }`}
              >
                {r.reason}
              </span>
              {r.noUsablePhone && (
                <span className="mt-1 block text-xs font-semibold text-[#7a5500]">{PHONE_WARNING}</span>
              )}
              {/* v0.15.1, Batch 4, audit J-P1-07: the consent line sits
                  directly above the call button — the grant is read
                  where the call is placed, not on another page. */}
              <span className="mt-1 block text-xs leading-relaxed text-vault-muted">
                Consent — {r.consentLabel}
              </span>
              <ConsentUnblockHint state={r.consentBlockedState} withdrawnAt={r.consentWithdrawnAt} className="mt-1" />
              {r.policy && (
                <span
                  className={`mt-1 block text-xs leading-relaxed ${r.policy.allowed ? "text-accent" : "text-[#7a5500]"}`}
                  role="note"
                  aria-label={r.policy.allowed ? "Follow-up allowed" : "Follow-up blocked"}
                >
                  {r.policy.allowed ? "Follow-up allowed" : "Follow-up blocked"} — {r.policy.reason}{" "}
                  Reconsider: {r.policy.reconsider}.
                  {r.policy.humanReview ? " Human review required." : ""}
                </span>
              )}
              {/* v0.21.2 (final audit B7): the phone button only renders when
                  physical dispatch is enabled — otherwise the server refuses
                  every press. Follow-up today is the retailer link and the
                  browser negotiation below. */}
              {r.policy?.allowed && !r.disputed && dispatchEnabled && (
                <PhoneCallButton invoiceId={r.invoiceId} permission={r.permission} latestCall={r.latestCall} />
              )}
              {r.nextInstalment && (
                <span className="mt-1 block text-xs leading-relaxed text-vault-muted">
                  Next instalment {r.nextInstalment.index} of {r.nextInstalment.total} —{" "}
                  {formatTaka(r.nextInstalment.amount)} due {r.nextInstalment.dueDate} — to arrange, not locked yet.
                </span>
              )}
            </div>
            <div className="max-w-[48%] break-all text-right">
              <b className="block whitespace-nowrap text-[0.95rem] font-semibold text-vault-ink">{formatTaka(r.amount)}</b>
              <span className="font-mono text-[11px] text-vault-muted">{r.number}</span>
            </div>
            <div className="w-full min-w-0 break-words sm:pl-9">
              <ConversationReview row={r}/>
            </div>
          </div>
        ))}
        {visible.length === 0 && sorted.length > 0 && (
          <p className="py-3 text-sm text-vault-muted">No rows match the search — clear it to see the full queue.</p>
        )}
      </div>
    </div>
  );
}
