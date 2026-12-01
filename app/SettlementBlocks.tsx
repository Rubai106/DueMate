"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

export interface OpenInvoice {
  id: number;
  number: string;
  amount: number;
  /** Outstanding balance (v0.11.1): what is still owed after any
   *  partial payments. */
  remaining: number;
  shopName: string;
}

/** A cash payment staff recorded but the owner has not confirmed yet
 *  (v0.11.7): unmatched, counts for nothing until confirmed. */
export interface PendingCashItem {
  id: number;
  invoiceId: number;
  invoiceNumber: string;
  shopName: string;
  amount: number;
  recordedBy: string;
  createdAt: string;
}

/** A bKash transaction number staff wrote down after the retailer
 *  paid on their own phone (v0.11.7): a note only, never a payment. */
export interface TrxNoteItem {
  id: number;
  invoiceId: number;
  invoiceNumber: string;
  shopName: string;
  trxNumber: string;
  recordedBy: string;
  createdAt: string;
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
  isAdmin = false,
  currentUsername = "",
  pendingCash = [],
  trxNotes = [],
}: {
  openInvoices: OpenInvoice[];
  isAdmin?: boolean;
  currentUsername?: string;
  pendingCash?: PendingCashItem[];
  trxNotes?: TrxNoteItem[];
}) {
  const router = useRouter();
  const [invId, setInvId] = useState(openInvoices[0]?.id ?? 0);
  const [busy, setBusy] = useState("");
  const [stripeMsg, setStripeMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [unknownMsg, setUnknownMsg] = useState<string | null>(null);
  const [cashInvId, setCashInvId] = useState(openInvoices[0]?.id ?? 0);
  const [cashAmount, setCashAmount] = useState("");
  const [cashMsg, setCashMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmMsg, setConfirmMsg] = useState<string | null>(null);
  const [trxInvId, setTrxInvId] = useState(openInvoices[0]?.id ?? 0);
  const [trxNumber, setTrxNumber] = useState("");
  const [trxMsg, setTrxMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Selections must survive router.refresh(): if the chosen invoice was just
  // settled, fall back to the first open one instead of pointing at nothing.
  const selId = openInvoices.some((i) => i.id === invId) ? invId : (openInvoices[0]?.id ?? 0);
  const cashSelId = openInvoices.some((i) => i.id === cashInvId) ? cashInvId : (openInvoices[0]?.id ?? 0);
  const trxSelId = openInvoices.some((i) => i.id === trxInvId) ? trxInvId : (openInvoices[0]?.id ?? 0);
  const selected = openInvoices.find((i) => i.id === selId);

  // Pending cash the viewer may see: the owner sees every staff
  // member's recorded cash; staff see only the cash they recorded
  // themselves — and never a Confirm button.
  const visiblePending = isAdmin
    ? pendingCash
    : pendingCash.filter((p) => p.recordedBy === currentUsername);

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

  async function cashRecord() {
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

  async function cashConfirm(paymentId: number) {
    setBusy(`confirm-${paymentId}`);
    setConfirmMsg(null);
    const res = await fetch("/api/payments/cash/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paymentId }),
    });
    const data = await res.json();
    setConfirmMsg(res.ok ? `✓ ${data.message}` : `✕ ${data.error ?? "Failed"}`);
    setBusy("");
    router.refresh();
  }

  async function trxNoteSave() {
    if (!trxSelId || !trxNumber.trim()) return;
    setBusy("trx");
    setTrxMsg(null);
    const res = await fetch("/api/payments/bkash/trx-note", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId: trxSelId, trxNumber: trxNumber.trim() }),
    });
    const data = await res.json();
    setTrxMsg(res.ok ? { ok: true, text: data.message } : { ok: false, text: data.error ?? "Failed" });
    setBusy("");
    if (res.ok) setTrxNumber("");
    router.refresh();
  }

  if (openInvoices.length === 0 && visiblePending.length === 0) {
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
        <span className={blockTitle}>Cash — owner confirms</span>
        <p className="mt-3 text-sm leading-relaxed text-white/70">
          Record the cash you collected. The owner must confirm it before
          the invoice counts it as paid — recording alone settles nothing.
        </p>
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
          onClick={cashRecord}
          disabled={busy !== "" || !cashAmount}
          className={`${goldBtn} mt-3 w-full`}
        >
          {busy === "cash" ? "Recording…" : "Record cash collected"}
        </button>
        <p className="mt-3 text-xs text-white/40">Recorded under your signed-in staff account — no name to type.</p>
        {cashMsg && (
          <p className={`mt-3 text-sm leading-relaxed ${cashMsg.ok ? "text-emerald-300" : "text-red-300"}`}>{cashMsg.text}</p>
        )}
      </div>

      <div className={blockCls}>
        <span className={blockTitle}>Cash waiting for owner confirmation</span>
        {visiblePending.length === 0 ? (
          <p className="mt-4 text-sm text-white/50">No cash waiting for confirmation.</p>
        ) : (
          <div className="mt-4 space-y-3">
            {visiblePending.map((p) => (
              <div key={p.id} className="rounded-xl border border-white/10 bg-white/5 px-4 py-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <b className="text-sm">{p.shopName} · {p.invoiceNumber}</b>
                    <p className="mt-0.5 text-xs text-white/50">
                      Recorded by {p.recordedBy || "staff"} · {p.createdAt.slice(0, 10)}
                    </p>
                  </div>
                  <b className="font-display text-lg font-black">৳{p.amount.toLocaleString("en-IN")}</b>
                </div>
                {isAdmin ? (
                  <button
                    onClick={() => cashConfirm(p.id)}
                    disabled={busy !== ""}
                    className={`${goldBtn} mt-3 w-full`}
                  >
                    {busy === `confirm-${p.id}` ? "Confirming…" : "Confirm — count it as paid"}
                  </button>
                ) : (
                  <p className="mt-2 text-xs text-gold-soft">Recorded — waiting for owner confirmation.</p>
                )}
              </div>
            ))}
          </div>
        )}
        {confirmMsg && <p className="mt-3 text-sm leading-relaxed text-white/75">{confirmMsg}</p>}
      </div>

      <div className={blockCls}>
        <span className={blockTitle}>bKash transaction number</span>
        <p className="mt-3 text-sm leading-relaxed text-white/70">
          The retailer pays on their own phone — tap Pay with bKash on
          their bills link. After they pay, write down the bKash
          transaction number they show you. This is a note only: it
          never marks anything paid. The owner checks it against the
          bKash statement.
        </p>
        <select
          className={inputCls + " mt-4"}
          value={trxSelId}
          onChange={(e) => { setTrxInvId(Number(e.target.value)); setTrxMsg(null); }}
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
            placeholder="bKash transaction number (e.g. TRX9…)"
            value={trxNumber}
            onChange={(e) => setTrxNumber(e.target.value)}
            aria-label="bKash transaction number"
          />
        </div>
        <button
          onClick={trxNoteSave}
          disabled={busy !== "" || !trxNumber.trim()}
          className={`${goldBtn} mt-3 w-full`}
        >
          {busy === "trx" ? "Saving…" : "Save transaction number"}
        </button>
        {trxMsg && (
          <p className={`mt-3 text-sm leading-relaxed ${trxMsg.ok ? "text-emerald-300" : "text-red-300"}`}>{trxMsg.text}</p>
        )}
        {trxNotes.length > 0 && (
          <div className="mt-4 space-y-2 border-t border-dashed border-white/10 pt-3">
            <p className="text-xs uppercase tracking-wider text-white/50">Noted transaction numbers</p>
            {trxNotes.map((n) => (
              <p key={n.id} className="text-sm text-white/75">
                <span className="font-mono text-xs text-white/60">{n.trxNumber}</span>
                {" — "}{n.shopName} · {n.invoiceNumber} · noted by {n.recordedBy || "staff"} · {n.createdAt.slice(0, 10)}
              </p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
