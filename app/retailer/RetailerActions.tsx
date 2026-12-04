"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { fill, type RetailerStrings } from "@/lib/retailer-i18n";

const inputCls =
  "w-full rounded-lg bg-white/5 border border-white/15 px-3 py-2 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-gold";
const goldBtn =
  "rounded-lg bg-gold px-5 py-2.5 text-sm font-bold text-[#231600] transition-colors hover:bg-gold-soft disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40";
const ghostBtn =
  "rounded-lg border border-white/20 px-4 py-2 text-sm font-semibold text-white/80 transition-colors hover:border-gold hover:text-white disabled:cursor-not-allowed disabled:border-white/10 disabled:text-white/40";
const fmt = (n: number) => "৳" + n.toLocaleString("en-IN");

export function ConfirmForm({ invoiceId, amount, t }: { invoiceId: number; amount: number; t: RetailerStrings }) {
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
    // The success line is localised here, not taken from the server:
    // the API answers in English, and the retailer reads this page in
    // Bangla by default. An error still shows the server's own words
    // (English) — localising error strings is a follow-up, recorded
    // in FIX_REPORT.md (Batch 4, item 4).
    setMsg(res.ok ? `✓ ${t.confirmSuccess}` : `✕ ${data.error}`);
    setBusy(false);
    if (res.ok) router.refresh();
  }

  return (
    <div className="mt-3">
      <p className="text-xs uppercase tracking-wider text-white/50">{t.confirmHeading}</p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <input className={inputCls} type="number" min="1" max={amount} value={value} onChange={(e) => setValue(e.target.value)} aria-label={t.amountLabel} />
        <input className={inputCls} placeholder={t.notePlaceholder} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <button onClick={confirm} disabled={busy || !Number(value)} className={`${goldBtn} mt-2 w-full`}>
        {busy ? t.confirming : fill(t.confirmButton, { amount: fmt(Number(value) || 0) })}
      </button>
      {!Number(value) && !busy && (
        <p className="mt-2 text-xs text-white/40">{t.amountHint}</p>
      )}
      <p className="mt-2 text-xs text-white/40">{t.confirmFootnote}</p>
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
export function DeleteCallHistoryForm({ t }: { t: RetailerStrings }) {
  const [armed, setArmed] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/retailer/delete-calls", { method: "POST" });
    const data = await res.json().catch(() => ({}));
    // Success line localised here — the API answers in English (see
    // ConfirmForm above for why; errors still show server words).
    setMsg(res.ok ? `✓ ${t.deleteSuccess}` : `✕ ${data.error ?? t.deleteError}`);
    setBusy(false);
    setArmed(false);
  }

  return (
    <div className="mt-3">
      <p className="text-xs uppercase tracking-wider text-white/50">{t.deleteHeading}</p>
      <p className="mt-2 text-sm leading-relaxed text-white/70">
        {t.deleteBody}
      </p>
      {!armed ? (
        <button onClick={() => setArmed(true)} className={`${ghostBtn} mt-2 w-full`}>
          {t.deleteButton}
        </button>
      ) : (
        <button onClick={remove} disabled={busy} className={`${ghostBtn} mt-2 w-full`}>
          {busy ? t.deleting : t.deleteConfirmButton}
        </button>
      )}
      {msg && <p className="mt-2 text-sm leading-relaxed text-white/75">{msg}</p>}
    </div>
  );
}

export function PayWithBkash({ invoiceId, amount, remaining, sandbox, t }: { invoiceId: number; amount: number; remaining: number; sandbox: boolean; t: RetailerStrings }) {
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
      <p className="text-xs uppercase tracking-wider text-white/50">{t.payHeading}</p>
      {sandbox && (
        <p className="mt-2 rounded-xl border border-pink-400/40 bg-pink-400/10 px-4 py-3 text-sm text-pink-200">
          {t.paySandbox}
        </p>
      )}
      <p className="mt-2 text-sm leading-relaxed text-white/70">
        {fill(t.payBody, { remaining: fmt(remaining) })}
      </p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <input
          className={inputCls}
          type="number"
          min="1"
          max={remaining}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-label={t.payAmountLabel}
        />
        <span className="self-center text-sm text-white/50">{fill(t.ofTotal, { amount: fmt(amount) })}</span>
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
        {busy ? t.openingBkash : fill(t.payButton, { amount: fmt(Number(value) || 0) })}
      </button>
      {(() => {
        const payAmount = Number(value);
        return (!Number.isFinite(payAmount) || payAmount < 1 || payAmount > remaining) && !busy ? (
          <p className="mt-2 text-xs text-white/40">{fill(t.payAmountHint, { remaining: fmt(remaining) })}</p>
        ) : null;
      })()}
      {msg && <p className="mt-2 text-sm leading-relaxed text-white/75">{msg}</p>}
    </div>
  );
}

export function DisputeForm({ invoiceId, t }: { invoiceId: number; t: RetailerStrings }) {  const router = useRouter();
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
      body: JSON.stringify({ invoiceId, category, reason: detail.trim() || t.disputeLabels[category] }),
    });
    const data = await res.json();
    // Success line localised here — the API answers in English (see
    // ConfirmForm above; errors still show server words).
    setMsg(res.ok ? `✓ ${t.disputeSuccess}` : `✕ ${data.error}`);
    setBusy(false);
    if (res.ok) router.refresh();
  }

  return (
    <div className="mt-3">
      <p className="text-xs uppercase tracking-wider text-white/50">{t.disputeHeading}</p>
      <select className={inputCls + " mt-2"} value={category} onChange={(e) => setCategory(e.target.value)}>
        {Object.entries(t.disputeLabels).map(([v, l]) => (
          <option key={v} value={v} className="text-black">{l}</option>
        ))}
      </select>
      <input className={inputCls + " mt-2"} placeholder={t.disputePlaceholder} value={detail} onChange={(e) => setDetail(e.target.value)} />
      <button onClick={report} disabled={busy} className={`${ghostBtn} mt-2 w-full`}>
        {busy ? t.reporting : t.reportButton}
      </button>
      {msg && <p className="mt-2 text-sm leading-relaxed text-white/75">{msg}</p>}
    </div>
  );
}

export function WeeklyCapForm({ currentCap, t }: { currentCap: number; t: RetailerStrings }) {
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
    // Success line localised here — the API answers in English (see
    // ConfirmForm above; errors still show server words).
    setMsg(res.ok ? `✓ ${fill(t.capSuccess, { cap: fmt(cap) })}` : `✕ ${data.error}`);
    setBusy(false);
    if (res.ok) router.refresh();
  }

  return (
    <div className="mt-3">
      <p className="text-xs uppercase tracking-wider text-white/50">{t.capHeading}</p>
      <p className="mt-2 text-sm leading-relaxed text-white/70">
        {fill(t.capBody, { cap: fmt(currentCap) })}
      </p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <input
          className={inputCls}
          type="number"
          min="0"
          step="1"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-label={t.capLabel}
        />
        <span className="self-center text-sm text-white/50">{t.perWeek}</span>
      </div>
      <button
        onClick={save}
        disabled={busy || !Number.isFinite(Number(value)) || Number(value) < 0}
        className={`${goldBtn} mt-2 w-full`}
      >
        {busy ? t.savingCap : t.saveCapButton}
      </button>
      {(!Number.isFinite(Number(value)) || Number(value) < 0) && !busy && (
        <p className="mt-2 text-xs text-white/40">{t.capHint}</p>
      )}
      {msg && <p className="mt-2 text-sm leading-relaxed text-white/75">{msg}</p>}
    </div>
  );
}
