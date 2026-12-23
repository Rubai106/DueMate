"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { csrfHeaders } from "@/lib/csrf-client";
import { formatTaka, parseTakaInput, takaDigits } from "@/lib/format";
import { formatDateBD } from "@/lib/dates";
import { ghostBtn, goldBtn, inputCls } from "@/lib/ui";

type Bill = { id:number; number:string; version:number; balance:number; due:string };
type Line = Bill & { entered:number };

// Split allocation (v0.22.3): the owner enters how much of this
// receipt goes to each invoice. Amounts may cover several invoices
// and may leave a remainder unallocated. Nothing is pre-filled or
// guessed. Entered lines survive invoice searches, so a receipt can
// be split across bills found one search at a time.
export default function CashAssignment({paymentId,amount,receiptAmount,bills,owner,searchTerm=""}: {
  paymentId:number; amount:number; receiptAmount:number; bills:Bill[]; owner:boolean; searchTerm?:string;
}) {
  const router = useRouter();
  const [lines, setLines] = useState<Record<number,Line>>({});
  // Invoice search is a page navigation, so entered lines persist
  // in sessionStorage across searches for this receipt.
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(`cash-split-${paymentId}`);
      if (saved) setLines(JSON.parse(saved));
    } catch { /* preview still works without storage */ }
  }, [paymentId]);
  useEffect(() => {
    try { sessionStorage.setItem(`cash-split-${paymentId}`, JSON.stringify(lines)); } catch { /* ignore */ }
  }, [paymentId, lines]);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  // Capture the remainder at success time: router.refresh() would
  // re-render with the post-allocation amount and the live
  // `remainder` (amount - entered) would go negative, erasing the
  // "remains unallocated" confirmation (CI #143 race).
  const [success, done] = useState<{codes:string[]; remainder:number; bills:string[]}|null>(null);
  const [requestKey] = useState(() =>
    globalThis.crypto?.randomUUID?.() ?? `cash-${paymentId}-${Date.now()}`);
  const entered = Object.values(lines).filter(l => l.entered > 0);
  const total = entered.reduce((sum, l) => sum + l.entered, 0);
  const remainder = amount - total;
  const over = entered.some(l => l.entered > l.balance) || total > amount;

  if (success) return <div role="status" className="grid gap-3 break-words rounded-lg border border-[#bcdcc4] bg-[#eef7f0] px-3 py-3 text-sm text-[#1d5b2c]">
    <p>Cash #{paymentId} allocated to {success.bills.join(", ")}{success.remainder > 0 ? ` — ${formatTaka(success.remainder)} remains unallocated` : ""}.</p>
    <p className="flex flex-wrap gap-2">
      {success.codes.map(code => <a key={code} className={ghostBtn+" inline-flex min-h-11 items-center [overflow-wrap:anywhere]"} href={"/receipts/verify?code="+encodeURIComponent(code)}>Verify receipt {code}</a>)}
      <a className={ghostBtn+" inline-flex min-h-11 items-center"} href="/dashboard/settlement#cash-review">Refresh Settlement</a>
    </p>
  </div>;
  if (!amount) return <p className="text-sm text-vault-muted">Payment no longer available. Review the payment history.</p>;
  // A finder search with no match must not hide the bills already
  // entered or the running total: the message goes at the top of the
  // form and the entered lines stay visible below it.

  const setAmount = (bill: Bill, raw: string) => {
    fail("");
    const value = Math.trunc(parseTakaInput(raw));
    setLines(prev => {
      const next = {...prev};
      if (!raw || !Number.isFinite(value) || value <= 0) delete next[bill.id];
      else next[bill.id] = {...bill, entered:value};
      return next;
    });
  };

  return <form className="grid gap-4 text-sm" onSubmit={async e => {
    e.preventDefault();
    if (!entered.length || over || busy || !owner) return;
    const reason = new FormData(e.currentTarget).get("reason");
    setBusy(true);
    fail("");
    try {
      const response = await fetch("/api/payments/cash/allocate", {
        method:"POST", headers:{...csrfHeaders(),"Content-Type":"application/json"},
        body:JSON.stringify({paymentId, amount:receiptAmount, reason, requestKey,
          lines:entered.map(l => ({invoiceId:l.id, version:l.version, amount:l.entered}))})
      });
      const data = await response.json();
      if (response.ok && Array.isArray(data.codes) && data.codes.length) {
        try { sessionStorage.removeItem(`cash-split-${paymentId}`); } catch { /* ignore */ }
        done({codes:data.codes, remainder:Math.max(0,remainder), bills:entered.map(l => `${l.number} (${formatTaka(l.entered)})`)});
        // Always refresh (v0.26.2): skipping it when a remainder was
        // left unallocated left the settlement/retailer totals stale
        // until a manual reload. The success text above is captured
        // in state at success time, so the refresh re-rendering this
        // panel with the reduced amount cannot erase it (CI #143).
        router.refresh();
      } else fail(data.error || "Refresh and check the payment before retrying.");
    } catch {
      fail("Result unknown. Check the payment history before retrying — the same request will not allocate twice.");
    } finally { setBusy(false); }
  }}>
    {!bills.length && (
      <p role="status" className="rounded-lg border border-[#e6c770] bg-[#fbf1d3] px-3 py-2 text-sm text-[#5c4200]">
        {searchTerm
          ? <>No open invoice for this shop matches “{searchTerm}”. Check the number, or clear the search to see every open bill. Anything you already entered below is kept.</>
          : <>No open invoice for this shop fits an allocation. Check the number, holds and pending entries. Leave cash unallocated if unsure.</>}
      </p>
    )}
    <p className="text-vault-muted">Enter how much goes to each bill. Split it, or leave a remainder — nothing is allocated for you.</p>
    {/* v0.28.0: one row per bill (what it is, the amount box, what stays owed)
        in a list that scrolls on its own, so the total and button stay near. */}
    {bills.length > 0 && <ul className="max-h-[26rem] divide-y divide-hairline overflow-y-auto rounded-lg border border-hairline">
      {bills.map(b => {
        const line = lines[b.id];
        return <li key={b.id} className="px-3 py-2">
          <label className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <span className="min-w-0 flex-1 basis-40"><span className="sr-only">Amount for </span><b className="font-semibold">{b.number}</b>
              <span className="block text-xs text-vault-muted">{formatTaka(b.balance)} owed · due {formatDateBD(b.due)}</span></span>
            <span className="w-32 shrink-0"><input className={inputCls+" text-right tabular-nums"} type="text" inputMode="numeric"
              disabled={busy} value={line ? String(line.entered) : ""}
              onChange={e => setAmount(b, takaDigits(e.target.value))} placeholder="0"/></span>
          </label>
          {line && <p aria-live="polite" className="mt-1 text-right text-xs text-vault-muted">leaves <strong className="text-vault-ink">{formatTaka(b.balance - line.entered)}</strong> owed</p>}
        </li>;
      })}
    </ul>}
    {entered.length > 0 && <div aria-live="polite">
      <p className="font-semibold">Entered so far — kept across searches</p>
      <p className="text-vault-muted">{entered.map(l => `${l.number}: ${formatTaka(l.entered)}`).join(" · ")}</p>
      {over && <p role="alert" className="mt-1 text-[#b3261e]">Amounts exceed an invoice balance or the unallocated remainder.</p>}
    </div>}
    <p aria-live="polite" className="rounded-lg bg-[#f7f9f8] px-3 py-2">Allocating <strong>{formatTaka(total)}</strong> of {formatTaka(amount)} — remainder unallocated <strong>{formatTaka(Math.max(0, remainder))}</strong>.</p>
    {owner ? <div className="flex flex-wrap items-end gap-3">
      <label className="min-w-0 flex-1 basis-60 font-medium">Reason or ledger reference
        <input className={inputCls+" mt-1"} name="reason" required minLength={4} maxLength={300} disabled={!entered.length || busy}/>
      </label>
      <button className={goldBtn+" min-h-11 w-full sm:w-auto"} disabled={!entered.length || over || busy}>{busy ? "Allocating…" : "Apply confirmed cash"}</button>
    </div> : <p className="text-vault-muted">Only an owner can apply this payment.</p>}
    {error && <p role="alert" className="text-[#b3261e]">{error} <a className={ghostBtn+" my-2 inline-flex min-h-11 items-center"} href="/dashboard/settlement#cash-review">Reload</a></p>}
  </form>;
}
