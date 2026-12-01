"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

export interface OpenInvoice {
  id: number;
  number: string;
  amount: number;
  /** Outstanding balance (v0.11.1): what is still owed after any
   *  partial payments. The bKash amount field defaults to this. */
  remaining: number;
  shopName: string;
}

const inputCls =
  "w-full min-w-0 rounded-lg bg-white/5 border border-white/15 px-3 py-2 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-gold";
const blockCls =
  "rounded-3xl border border-white/12 bg-navy-900/70 p-5 text-left shadow-[0_30px_60px_-30px_rgba(0,0,0,0.8)] backdrop-blur-md sm:p-6";
const blockTitle =
  "font-mono text-[11px] uppercase tracking-[0.25em] text-white/60";
const goldBtn =
  "rounded-lg bg-gold px-5 py-2.5 text-sm font-bold text-[#231600] transition-colors hover:bg-gold-soft disabled:opacity-50";

export default function SettlementBlocks({
  openInvoices,
  bkashConfigured = false,
  bkashSandbox = true,
}: {
  openInvoices: OpenInvoice[];
  bkashConfigured?: boolean;
  bkashSandbox?: boolean;
}) {
  const router = useRouter();
  const [invId, setInvId] = useState(openInvoices[0]?.id ?? 0);
  const [busy, setBusy] = useState("");
  const [stripeMsg, setStripeMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [unknownMsg, setUnknownMsg] = useState<string | null>(null);
  const [bkashMsg, setBkashMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [cashInvId, setCashInvId] = useState(openInvoices[0]?.id ?? 0);
  const [cashAmount, setCashAmount] = useState("");
  const [cashMsg, setCashMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // bKash amount (v0.11.1): part-payments are allowed, so the field
  // defaults to the outstanding balance and can be lowered to ৳1
  // (the same minimum as cash — any positive amount).
  const [bkashAmount, setBkashAmount] = useState("");

  // Selections must survive router.refresh(): if the chosen invoice was just
  // settled, fall back to the first open one instead of pointing at nothing.
  const selId = openInvoices.some((i) => i.id === invId) ? invId : (openInvoices[0]?.id ?? 0);
  const cashSelId = openInvoices.some((i) => i.id === cashInvId) ? cashInvId : (openInvoices[0]?.id ?? 0);
  const selected = openInvoices.find((i) => i.id === selId);
  // The bKash amount resets whenever the selected invoice changes, so
  // it always defaults to that invoice's outstanding balance.
  useEffect(() => {
    setBkashAmount("");
    setBkashMsg(null);
  }, [selId]);

  async function stripePay(mode: "correct" | "wrong") {
    if (!selected) return;
    setBusy(mode);
    if (mode === "correct") setStripeMsg(null); else setUnknownMsg(null);
    await new Promise((r) => setTimeout(r, 800)); // simulated gateway pause; matching is real
    const res = await fetch("/api/payments/simulate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId: selId, mode }),
    });
    const data = await res.json();
    if (mode === "correct") {
      setStripeMsg(res.ok ? { ok: true, text: `✓ ${data.message} (${data.reference})` } : { ok: false, text: data.error ?? "Failed" });
    } else {
      setUnknownMsg(`⚑ ${data.message ?? data.error}`);
    }
    setBusy("");
    router.refresh();
  }

  async function bkashPay() {
    if (!selected) return;
    // Amount is the field value when typed, else the full outstanding
    // balance. The server re-checks it against the balance anyway.
    const amount = bkashAmount === "" ? selected.remaining : Number(bkashAmount);
    if (!Number.isFinite(amount) || amount < 1 || amount > selected.remaining) return;
    setBusy("bkash");
    setBkashMsg(null);
    const res = await fetch("/api/payments/bkash/create", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId: selId, amount }),
    });
    const data = await res.json();
    if (res.ok && data.bkashURL) {
      // bKash hosts the checkout: the retailer pays there with wallet +
      // OTP + PIN, then bKash calls our callback back.
      window.location.href = data.bkashURL as string;
      return;
    }
    setBkashMsg({ ok: false, text: data.error ?? "bKash payment could not be started." });
    setBusy("");
  }

  async function cashConfirm() {
    if (!cashSelId) return;
    setBusy("cash");
    setCashMsg(null);
    const res = await fetch("/api/payments/cash", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId: cashSelId, amount: Number(cashAmount) }),
    });
    const data = await res.json();
    setCashMsg(res.ok ? { ok: true, text: data.message } : { ok: false, text: data.error ?? "Failed" });
    setBusy("");
    if (res.ok) setCashAmount("");
    router.refresh();
  }

  if (openInvoices.length === 0) {
    return <p className="text-sm text-white/50">No open invoices right now.</p>;
  }

  return (
    <div className="grid gap-4 sm:gap-5 lg:grid-cols-2">
      <div className={blockCls}>
        <div className="flex items-center justify-between gap-2">
          <span className={blockTitle}>Stripe payment — simulated</span>
          <span className="rounded-full bg-gold/15 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-gold-soft">
            No real money
          </span>
        </div>
        <select className={inputCls + " mt-4"} value={selId} onChange={(e) => setInvId(Number(e.target.value))}>
          {openInvoices.map((i) => (
            <option key={i.id} value={i.id} className="text-black">
              {i.number} — {i.shopName} — ৳{i.amount.toLocaleString("en-IN")}
            </option>
          ))}
        </select>
        <input className={inputCls + " mt-3 font-mono"} defaultValue="4242 4242 4242 4242" readOnly aria-label="Test card" />
        <button onClick={() => stripePay("correct")} disabled={busy !== ""} className={`${goldBtn} mt-4 w-full`}>
          {busy === "correct" ? "Processing…" : `Pay ৳${(selected?.amount ?? 0).toLocaleString("en-IN")}`}
        </button>
        {stripeMsg && (
          <p className={`mt-3 text-sm leading-relaxed ${stripeMsg.ok ? "text-emerald-300" : "text-red-300"}`}>{stripeMsg.text}</p>
        )}
      </div>

      {bkashConfigured && (
        <div className={blockCls}>
          <div className="flex items-center justify-between gap-2">
            <span className={blockTitle}>bKash payment</span>
            {bkashSandbox ? (
              <span className="rounded-full bg-pink-500/15 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-pink-300">
                Sandbox — test payment
              </span>
            ) : (
              <span className="rounded-full bg-emerald-400/15 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                Live bKash
              </span>
            )}
          </div>
          <p className="mt-3 text-sm leading-relaxed text-white/70">
            Pay {selected ? `up to ৳${selected.remaining.toLocaleString("en-IN")} outstanding on ${selected.number}` : "the selected invoice"} with
            bKash — you will be taken to bKash to pay with your wallet, OTP and PIN.
            You can pay part now: the invoice settles only once it is fully paid.
            {bkashSandbox && " This is the bKash sandbox: no real money moves."}
          </p>
          <div className="mt-4">
            <input
              className={inputCls}
              type="number"
              min="1"
              max={selected?.remaining ?? 1}
              placeholder={`Amount ৳ (up to ${(selected?.remaining ?? 0).toLocaleString("en-IN")})`}
              value={bkashAmount}
              onChange={(e) => setBkashAmount(e.target.value)}
              aria-label="bKash amount"
            />
          </div>
          <button
            onClick={bkashPay}
            disabled={
              busy !== "" ||
              !selected ||
              (() => {
                const amount = bkashAmount === "" ? (selected?.remaining ?? 0) : Number(bkashAmount);
                return !Number.isFinite(amount) || amount < 1 || amount > (selected?.remaining ?? 0);
              })()
            }
            className="mt-4 w-full rounded-lg bg-[#e2136e] px-5 py-2.5 text-sm font-bold text-white transition-colors hover:bg-[#c0105e] disabled:opacity-50"
          >
            {busy === "bkash"
              ? "Opening bKash…"
              : `Pay with bKash — ৳${(bkashAmount === "" ? (selected?.remaining ?? 0) : Number(bkashAmount) || 0).toLocaleString("en-IN")}`}
          </button>
          {bkashMsg && (
            <p className={`mt-3 text-sm leading-relaxed ${bkashMsg.ok ? "text-emerald-300" : "text-red-300"}`}>{bkashMsg.text}</p>
          )}
        </div>
      )}

      <div className={blockCls}>
        <span className={blockTitle}>Unknown payment</span>
        <div className="mt-4">
          <button onClick={() => stripePay("wrong")} disabled={busy !== ""} className={`${goldBtn} w-full`}>
            {busy === "wrong" ? "Processing…" : "Send unreferenced payment"}
          </button>
        </div>
        {unknownMsg && <p className="mt-3 text-sm leading-relaxed text-red-300">{unknownMsg}</p>}
      </div>

      <div className={blockCls}>
        <span className={blockTitle}>Cash — authorised confirmation</span>
        <select
          className={inputCls + " mt-4"}
          value={cashSelId}
          onChange={(e) => { setCashInvId(Number(e.target.value)); setCashMsg(null); }}
        >
          {openInvoices.map((i) => (
            <option key={i.id} value={i.id} className="text-black">
              {i.number} — {i.shopName} — ৳{i.amount.toLocaleString("en-IN")}
            </option>
          ))}
        </select>
        <div className="mt-4">
          <input
            className={inputCls}
            type="number"
            min="1"
            placeholder="Amount ৳"
            value={cashAmount}
            onChange={(e) => setCashAmount(e.target.value)}
          />
        </div>
        <button
          onClick={cashConfirm}
          disabled={busy !== "" || !cashAmount}
          className={`${goldBtn} mt-3 w-full`}
        >
          {busy === "cash" ? "Recording…" : "Confirm cash payment"}
        </button>
        <p className="mt-3 text-xs text-white/40">Recorded under your signed-in staff account — no name to type.</p>
        {cashMsg && (
          <p className={`mt-3 text-sm leading-relaxed ${cashMsg.ok ? "text-emerald-300" : "text-red-300"}`}>{cashMsg.text}</p>
        )}
      </div>
    </div>
  );
}
