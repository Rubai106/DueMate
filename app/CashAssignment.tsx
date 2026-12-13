"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { csrfHeaders } from "@/lib/csrf-client";
import { formatTaka } from "@/lib/format";
import { ghostBtn, goldBtn, inputCls } from "@/lib/ui";

type Bill = { id:number; number:string; version:number; balance:number; due:string };

export default function CashAssignment({paymentId,amount,bills,owner}: {
  paymentId:number; amount:number; bills:Bill[]; owner:boolean;
}) {
  const router = useRouter();
  const [choice, choose] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const [code, done] = useState("");
  const bill = bills.find(b => String(b.id) === choice);
  if (code) return <div role="status" className="break-words">
    Cash #{paymentId} allocated. <a className={ghostBtn+" inline-block my-2"} href={"/receipts/verify?code="+encodeURIComponent(code)}>Verify receipt {code}</a>
    <a className={ghostBtn+" block"} href="/dashboard/settlement#cash-review">Refresh Settlement</a>
  </div>;
  if (!amount) return <p>Payment no longer available. Review the payment history.</p>;
  if (!bills.length) return <p>No matching open invoice fits the full amount. Check the number, holds and pending entries. Leave cash unallocated if unsure.</p>;
  return <form className="grid gap-3" onSubmit={async e => {
    e.preventDefault();
    if (!bill || busy || !owner) return;
    const reason = new FormData(e.currentTarget).get("reason");
    setBusy(true);
    fail("");
    try {
      const response = await fetch("/api/payments/cash/allocate", {
        method:"POST", headers:{...csrfHeaders(),"Content-Type":"application/json"},
        body:JSON.stringify({paymentId,amount,invoiceId:bill.id,version:bill.version,reason})
      });
      const data = await response.json();
      if (response.ok && data.code) {
        done(data.code);
        router.refresh();
      } else fail(data.error || "Refresh and check the payment before retrying.");
    } catch {
      fail("Result unknown. Check the payment history before retrying.");
    } finally { setBusy(false); }
  }}>
    <label>Invoice for this cash
      <select className={inputCls} disabled={busy} value={choice} onChange={e=>{choose(e.target.value);fail("");}} required>
        <option value="">Choose an invoice</option>
        {bills.map(b=><option key={b.id} value={b.id}>{b.number} · {formatTaka(b.balance)} · due {b.due}</option>)}
      </select>
    </label>
    {bill && <p aria-live="polite">{bill.number} · {formatTaka(bill.balance)} less {formatTaka(amount)} leaves <strong>{formatTaka(bill.balance-amount)}</strong>.</p>}
    {owner ? <>
      <label>Reason or ledger reference
        <input className={inputCls} name="reason" key={choice} required minLength={4} maxLength={300} disabled={!bill || busy}/>
      </label>
      <button className={goldBtn} disabled={!bill || busy}>{busy ? "Allocating…" : "Apply confirmed cash"}</button>
    </> : <p>Only an owner can apply this payment.</p>}
    {error && <p role="alert">{error} <a className={ghostBtn+" inline-block my-2"} href="/dashboard/settlement#cash-review">Reload</a></p>}
  </form>;
}
