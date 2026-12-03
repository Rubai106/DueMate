"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

const inputCls =
  "w-full rounded-lg bg-white/5 border border-white/15 px-3 py-2 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-gold";
const goldBtn =
  "rounded-lg bg-gold px-5 py-2.5 text-sm font-bold text-[#231600] transition-colors hover:bg-gold-soft disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40";
const ghostBtn =
  "rounded-lg border border-white/20 px-4 py-2 text-sm font-semibold text-white/80 transition-colors hover:border-gold hover:text-white disabled:cursor-not-allowed disabled:border-white/10 disabled:text-white/40";
const fmt = (n: number) => "৳" + n.toLocaleString("en-IN");

export const DISPUTE_LABELS: Record<string, string> = {
  MISSING_PAYMENT: "Missing payment — I paid, it is not showing",
  RETURN: "Return — goods were returned",
  WRONG_CHARGE: "Wrong charge — the bill is wrong",
  OTHER: "Something else",
};

export function ConfirmForm({ invoiceId, amount }: { invoiceId: number; amount: number }) {
  const router = useRouter();
  const [value, setValue] = useState(String(amount));
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/retailer/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId, amount: Number(value), note }),
    });
    const data = await res.json();
    setMsg(res.ok ? `✓ ${data.message}` : `✕ ${data.error}`);
    setBusy(false);
    if (res.ok) router.refresh();
  }

  return (
    <div className="mt-3">
      <p className="text-xs uppercase tracking-wider text-white/50">Confirm this balance</p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <input className={inputCls} type="number" min="1" max={amount} value={value} onChange={(e) => setValue(e.target.value)} aria-label="Amount to confirm" />
        <input className={inputCls} placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <button onClick={confirm} disabled={busy || !Number(value)} className={`${goldBtn} mt-2 w-full`}>
        {busy ? "Confirming…" : `Confirm ${fmt(Number(value) || 0)} — this is correct`}
      </button>
      {!Number(value) && !busy && (
        <p className="mt-2 text-xs text-white/40">Enter the amount above first — the button stays grey until there is one.</p>
      )}
      <p className="mt-2 text-xs text-white/40">Confirming records an agreement, not a payment. Money still moves through settlement.</p>
      {msg && <p className="mt-2 text-sm leading-relaxed text-white/75">{msg}</p>}
    </div>
  );
}

// Delete my call recordings (v0.12.2, ~73 plan Batch 1, audit E §14
// F8 — the retailer's own erasure path). Two taps: the first arms
// it, the second deletes, because deletion cannot be undone. Only
// the words of the calls go — invoices, promises, and payments are
// untouched, and the record that a call happened stays. Recordings
// are otherwise deleted automatically after 90 days.
export function DeleteCallHistoryForm() {
  const [armed, setArmed] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/retailer/delete-calls", { method: "POST" });
    const data = await res.json().catch(() => ({}));
    setMsg(res.ok ? `✓ ${data.message}` : `✕ ${data.error ?? "The recordings could not be deleted."}`);
    setBusy(false);
    setArmed(false);
  }

  return (
    <div className="mt-3">
      <p className="text-xs uppercase tracking-wider text-white/50">Your call recordings — you can delete them</p>
      <p className="mt-2 text-sm leading-relaxed text-white/70">
        Recordings of calls to you are kept for 90 days and then deleted
        automatically. You can delete them sooner here. Only the words
        go — your invoices, promises, and payments stay exactly as they
        are.
      </p>
      {!armed ? (
        <button onClick={() => setArmed(true)} className={`${ghostBtn} mt-2 w-full`}>
          Delete my call recordings
        </button>
      ) : (
        <button onClick={remove} disabled={busy} className={`${ghostBtn} mt-2 w-full`}>
          {busy ? "Deleting…" : "Tap again to delete — this cannot be undone"}
        </button>
      )}
      {msg && <p className="mt-2 text-sm leading-relaxed text-white/75">{msg}</p>}
    </div>
  );
}

export function PayWithBkash({ invoiceId, amount, remaining, sandbox }: { invoiceId: number; amount: number; remaining: number; sandbox: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState(String(remaining));
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function pay() {
    const payAmount = Number(value);
    if (!Number.isFinite(payAmount) || payAmount < 1 || payAmount > remaining) return;
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/retailer/payments/bkash/create", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId, amount: payAmount }),
    });
    const data = await res.json();
    if (res.ok && data.bkashURL) {
      // bKash hosts the checkout: you pay there with your own wallet,
      // OTP and PIN — DueMate never sees them.
      window.location.href = data.bkashURL as string;
      return;
    }
    setMsg(`✕ ${data.error ?? "bKash payment could not be started."}`);
    setBusy(false);
    router.refresh();
  }

  return (
    <div className="mt-3">
      <p className="text-xs uppercase tracking-wider text-white/50">Pay with bKash — from your own phone</p>
      {sandbox && (
        <p className="mt-2 rounded-xl border border-pink-400/40 bg-pink-400/10 px-4 py-3 text-sm text-pink-200">
          Sandbox — test payment, no real money moves.
        </p>
      )}
      <p className="mt-2 text-sm leading-relaxed text-white/70">
        You will be taken to bKash to pay with your own wallet, OTP and
        PIN. You can pay part now: the bill settles only once it is fully
        paid. {fmt(remaining)} still outstanding on this invoice.
      </p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <input
          className={inputCls}
          type="number"
          min="1"
          max={remaining}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-label="bKash amount"
        />
        <span className="self-center text-sm text-white/50">of {fmt(amount)} total</span>
      </div>
      <button
        onClick={pay}
        disabled={
          busy ||
          (() => {
            const payAmount = Number(value);
            return !Number.isFinite(payAmount) || payAmount < 1 || payAmount > remaining;
          })()
        }
        className="mt-2 w-full rounded-lg bg-[#e2136e] px-5 py-2.5 text-sm font-bold text-white transition-colors hover:bg-[#c0105e] disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40"
      >
        {busy ? "Opening bKash…" : `Pay with bKash — ${fmt(Number(value) || 0)}`}
      </button>
      {(() => {
        const payAmount = Number(value);
        return (!Number.isFinite(payAmount) || payAmount < 1 || payAmount > remaining) && !busy ? (
          <p className="mt-2 text-xs text-white/40">Enter an amount between ৳1 and {fmt(remaining)}.</p>
        ) : null;
      })()}
      {msg && <p className="mt-2 text-sm leading-relaxed text-white/75">{msg}</p>}
    </div>
  );
}

export function DisputeForm({ invoiceId }: { invoiceId: number }) {  const router = useRouter();
  const [category, setCategory] = useState("WRONG_CHARGE");
  const [detail, setDetail] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function report() {
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/retailer/dispute", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId, category, reason: detail.trim() || DISPUTE_LABELS[category] }),
    });
    const data = await res.json();
    setMsg(res.ok ? `✓ ${data.message}` : `✕ ${data.error}`);
    setBusy(false);
    if (res.ok) router.refresh();
  }

  return (
    <div className="mt-3">
      <p className="text-xs uppercase tracking-wider text-white/50">Something is wrong with this bill?</p>
      <select className={inputCls + " mt-2"} value={category} onChange={(e) => setCategory(e.target.value)}>
        {Object.entries(DISPUTE_LABELS).map(([v, l]) => (
          <option key={v} value={v} className="text-black">{l}</option>
        ))}
      </select>
      <input className={inputCls + " mt-2"} placeholder="What happened? (e.g. paid ৳5,000 on 2 Dec, not showing)" value={detail} onChange={(e) => setDetail(e.target.value)} />
      <button onClick={report} disabled={busy} className={`${ghostBtn} mt-2 w-full`}>
        {busy ? "Reporting…" : "Report it — a person reviews, no calls until then"}
      </button>
      {msg && <p className="mt-2 text-sm leading-relaxed text-white/75">{msg}</p>}
    </div>
  );
}

export function WeeklyCapForm({ currentCap }: { currentCap: number }) {
  const router = useRouter();
  const [value, setValue] = useState(String(currentCap));
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const cap = Number(value);
    if (!Number.isFinite(cap) || cap < 0) return;
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/retailer/cap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ weeklyCap: cap }),
    });
    const data = await res.json();
    setMsg(res.ok ? `✓ ${data.message}` : `✕ ${data.error}`);
    setBusy(false);
    if (res.ok) router.refresh();
  }

  return (
    <div className="mt-3">
      <p className="text-xs uppercase tracking-wider text-white/50">Your weekly promise cap — you set it</p>
      <p className="mt-2 text-sm leading-relaxed text-white/70">
        Promises in any one week cannot total more than this cap. It is
        yours to set — the distributor cannot raise it for you, and a
        promise above it is refused with a smaller amount suggested
        instead. Current cap: <b className="text-white">{fmt(currentCap)}</b> per week.
      </p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <input
          className={inputCls}
          type="number"
          min="0"
          step="1"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-label="Weekly promise cap in taka"
        />
        <span className="self-center text-sm text-white/50">taka per week</span>
      </div>
      <button
        onClick={save}
        disabled={busy || !Number.isFinite(Number(value)) || Number(value) < 0}
        className={`${goldBtn} mt-2 w-full`}
      >
        {busy ? "Saving…" : "Save my weekly cap"}
      </button>
      {(!Number.isFinite(Number(value)) || Number(value) < 0) && !busy && (
        <p className="mt-2 text-xs text-white/40">Enter a cap of ৳0 or more first.</p>
      )}
      {msg && <p className="mt-2 text-sm leading-relaxed text-white/75">{msg}</p>}
    </div>
  );
}
