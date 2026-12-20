"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { fill, retailerError, type RetailerStrings } from "@/lib/retailer-i18n";
// v0.16.0, P2 batch, audit J-P2-02: the input + button atoms live in
// the shared module now — this file used to carry its own copies in
// the old navy/gold tokens.
import { inputCls, goldBtn, ghostBtn } from "@/lib/ui";
import { formatTaka, parseTakaInput } from "@/lib/format";
import { csrfHeaders } from "@/lib/csrf-client";


export function ConfirmForm({ invoiceId, amount, balanceVersion, t }: { invoiceId: number; amount: number; balanceVersion:number; t: RetailerStrings }) {
  const router = useRouter();
  const [value, setValue] = useState(String(amount));
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  async function confirm() {
    if (confirmed) return;
    // Confirming means agreeing the exact remaining balance — an
    // amount above (or below) it is refused by the server, so say
    // which field is wrong here, in the page's language, instead of
    // after a round trip.
    if (parseTakaInput(value) !== amount) {
      setMsg(`✕ ${retailerError(t, "confirm amount must match the remaining balance")}`);
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
    const res = await fetch("/api/retailer/confirm", {
      method: "POST",
      headers: { ...csrfHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId, amount: parseTakaInput(value), balanceVersion, note }),
    });
    const data = await res.json();
    // The success line is localised here, not taken from the server:
    // the API answers in English, and the retailer reads this page in
    // Bangla by default. An error still shows the server's own words
    // (English) — localising error strings is a follow-up, recorded
    // in FIX_REPORT.md (Batch 4, item 4).
    setMsg(res.ok ? `✓ ${t.confirmSuccess}` : `✕ ${retailerError(t, data.error)}`);
    if (res.ok) { setConfirmed(true); router.refresh(); }
    } catch { setMsg(t.connectionError); }
    finally { setBusy(false); }
  }

  return (
    <div className="mt-3">
      <p className="text-xs uppercase tracking-wider text-vault-muted">{t.confirmHeading}</p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <input className={inputCls} type="number" min="1" max={amount} value={value} disabled={confirmed} onChange={(e) => setValue(e.target.value)} aria-label={t.amountLabel} />
        <input className={inputCls} placeholder={t.notePlaceholder} value={note} disabled={confirmed} onChange={(e) => setNote(e.target.value)} />
      </div>
      <button onClick={confirm} disabled={busy || confirmed || !parseTakaInput(value)} className={`${goldBtn} mt-2 w-full`}>
        {confirmed ? `✓ ${t.confirmSuccess}` : busy ? t.confirming : fill(t.confirmButton, { amount: formatTaka(parseTakaInput(value) || 0) })}
      </button>
      {!parseTakaInput(value) && !busy && (
        <p className="mt-2 text-xs text-vault-muted">{t.amountHint}</p>
      )}
      <p className="mt-2 text-xs text-vault-muted">{t.confirmFootnote}</p>
      {msg && <p className="mt-2 text-sm leading-relaxed text-vault-muted">{msg}</p>}
    </div>
  );
}

// Delete my call transcripts (v0.12.2, ~73 plan Batch 1, audit E §14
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
    const res = await fetch("/api/retailer/delete-calls", { headers: csrfHeaders(), method: "POST" });
    const data = await res.json().catch(() => ({}));
    // Success line localised here — the API answers in English (see
    // ConfirmForm above for why; errors still show server words).
    setMsg(res.ok ? `✓ ${t.deleteSuccess}` : `✕ ${retailerError(t, data.error, t.deleteError)}`);
    setBusy(false);
    setArmed(false);
  }

  return (
    <div className="mt-3">
      <p className="text-xs uppercase tracking-wider text-vault-muted">{t.deleteHeading}</p>
      <p className="mt-2 text-sm leading-relaxed text-vault-muted">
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
      {msg && <p className="mt-2 text-sm leading-relaxed text-vault-muted">{msg}</p>}
    </div>
  );
}

// Call permission (v0.19.0, item A1 — strict consent): the retailer
// grants, on their own link page, that DueMate may call them about
// their bills. One tap records the grant (consent version +
// timestamp, channel 'retailer-link') via /api/retailer/consent —
// that recorded grant is what the call gate requires before any
// call. Granting here never means agreeing to pay; the copy says
// so. When a grant is already on file the form says so instead of
// asking again; stopping calls is by saying so on a call (which
// revokes the grant at once) or by asking the distributor.
export function ConsentGrantForm({ t, alreadyGranted, source = null }: {
  t: RetailerStrings; alreadyGranted: boolean;
  /** Where the recorded grant came from, so the label never claims
   *  the retailer tapped here when staff attested it in person. */
  source?: "link" | "in-person" | "phone" | null;
}) {
  const [granted, setGranted] = useState(alreadyGranted);
  const [grantedSource, setGrantedSource] = useState(source);
  const [armed, setArmed] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function grant() {
    // Withdrawing is two taps, like deleting transcripts: the first
    // arms it and says what happens, the second withdraws.
    if (granted && !armed) { setArmed(true); setMsg(null); return; }
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/retailer/consent", { headers: {...csrfHeaders(),"Content-Type":"application/json"}, method: "POST",body:JSON.stringify({allowed:!granted}) });
    const data = await res.json().catch(() => ({}));
    setMsg(res.ok ? (granted ? t.consentStopped : `✓ ${t.consentSuccess}`) : `✕ ${retailerError(t, data.error, t.consentError)}`);
    setBusy(false);
    setArmed(false);
    if (res.ok) { setGrantedSource(granted ? null : "link"); setGranted(!granted); }
  }

  const grantedText = grantedSource === "link" ? t.consentGrantedLink
    : grantedSource === "in-person" || grantedSource === "phone"
      ? fill(t.consentGrantedAttested, { how: grantedSource === "in-person" ? t.consentHowInPerson : t.consentHowPhone })
      : t.consentGranted;
  return (
    <div className="mt-3">
      <p className="text-xs uppercase tracking-wider text-vault-muted">{t.consentHeading}</p>
      <p className="mt-2 text-sm leading-relaxed text-vault-muted">
        {granted ? grantedText : t.consentBody}
      </p>
      {(
        <button onClick={grant} disabled={busy} className={`${goldBtn} mt-2 w-full`}>
          {busy ? t.consenting : granted ? (armed ? t.consentWithdrawConfirmButton : t.consentWithdrawButton) : t.consentButton}
        </button>
      )}
      {msg && <p role="status" className="mt-2 text-sm leading-relaxed text-vault-muted">{msg}</p>}
    </div>
  );
}

export function PayWithBkash({ invoiceId, amount, remaining, sandbox, t }: { invoiceId: number; amount: number; remaining: number; sandbox: boolean; t: RetailerStrings }) {
  const router = useRouter();
  const [value, setValue] = useState(String(remaining));
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function pay() {
    const payAmount = parseTakaInput(value);
    if (!Number.isInteger(payAmount) || payAmount < 1) {
      setMsg(`✕ ${retailerError(t, "amount must be a whole number of taka above 0", "bKash payment could not be started.")}`);
      return;
    }
    if (payAmount > remaining) return;
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/retailer/payments/bkash/create", {
      method: "POST",
      headers: { ...csrfHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId, amount: payAmount }),
    });
    const data = await res.json();
    if (res.ok && data.bkashURL) {
      // bKash hosts the checkout: you pay there with your own wallet,
      // OTP and PIN — DueMate never sees them.
      window.location.href = data.bkashURL as string;
      return;
    }
    setMsg(`✕ ${retailerError(t, data.error, "bKash payment could not be started.")}`);
    setBusy(false);
    router.refresh();
  }

  return (
    <div className="mt-3">
      <p className="text-xs uppercase tracking-wider text-vault-muted">{t.payHeading}</p>
      {sandbox && (
        <p className="mt-2 rounded-xl border border-[#e2136e]/50 bg-[#fde7f1] px-4 py-3 text-sm font-semibold text-[#8a0f45]">
          {t.paySandbox}
        </p>
      )}
      <p className="mt-2 text-sm leading-relaxed text-vault-muted">
        {fill(t.payBody, { remaining: formatTaka(remaining) })}
      </p>
      <p className="mt-1 text-sm font-semibold text-vault-ink">
        {fill(t.payOutstanding, { remaining: formatTaka(remaining) })}
      </p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <input
          className={inputCls}
          type="text"
          inputMode="numeric"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-label={t.payAmountLabel}
        />
        <span className="self-center text-sm text-vault-muted">{fill(t.ofTotal, { amount: formatTaka(amount) })}</span>
      </div>
      <button
        onClick={pay}
        disabled={
          busy ||
          (() => {
            const payAmount = parseTakaInput(value);
            return !Number.isFinite(payAmount) || payAmount < 1 || payAmount > remaining;
          })()
        }
        className="mt-2 w-full rounded-lg bg-[#e2136e] px-5 py-2.5 text-sm font-bold text-white transition-colors hover:bg-[#c0105e] disabled:cursor-not-allowed disabled:bg-black/[0.06] disabled:text-vault-muted/60"
      >
        {busy ? t.openingBkash : fill(t.payButton, { amount: formatTaka(parseTakaInput(value) || 0) })}
      </button>
      {(() => {
        const payAmount = parseTakaInput(value);
        return (!Number.isFinite(payAmount) || payAmount < 1 || payAmount > remaining) && !busy ? (
          <p className="mt-2 text-xs text-vault-muted">{fill(t.payAmountHint, { remaining: formatTaka(remaining) })}</p>
        ) : null;
      })()}
      {msg && <p className="mt-2 text-sm leading-relaxed text-vault-muted">{msg}</p>}
    </div>
  );
}

export function DisputeForm({ invoiceId, remaining, t }: { invoiceId: number; remaining?: number; t: RetailerStrings }) {  const router = useRouter();
  const [category, setCategory] = useState("WRONG_CHARGE");
  const [detail, setDetail] = useState("");
  const [part, setPart] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function report() {
    if (done) return;
    // The disputed part can never exceed what is still outstanding —
    // say so here, with the real remaining figure, not after a round
    // trip that blames the whole-number format.
    const partAmount = part ? parseTakaInput(part) : null;
    if (partAmount !== null && (!Number.isSafeInteger(partAmount) || partAmount <= 0)) {
      setMsg(`✕ ${retailerError(t, "disputed amount must be a whole taka amount")}`);
      return;
    }
    if (partAmount !== null && remaining !== undefined && partAmount > remaining) {
      setMsg(`✕ ${retailerError(t, "disputed amount exceeds the remaining balance")}`);
      return;
    }
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/retailer/dispute", {
      method: "POST",
      headers: { ...csrfHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId, category, reason: detail.trim() || t.disputeLabels[category], disputedAmount: part ? parseTakaInput(part) : null }),
    });
    const data = await res.json();
    // Success line localised here — the API answers in English (see
    // ConfirmForm above; errors still show server words).
    setMsg(res.ok ? `✓ ${t.disputeSuccess}` : `✕ ${retailerError(t, data.error)}`);
    setBusy(false);
    if (res.ok) { setDone(true); router.refresh(); }
  }

  return (
    <div className="mt-3">
      <p className="text-xs uppercase tracking-wider text-vault-muted">{t.disputeHeading}</p>
      <select className={inputCls + " mt-2"} value={category} onChange={(e) => setCategory(e.target.value)}>
        {Object.entries(t.disputeLabels).map(([v, l]) => (
          <option key={v} value={v} className="text-black">{l}</option>
        ))}
      </select>
      <input className={inputCls + " mt-2"} placeholder={t.disputePlaceholder} value={detail} onChange={(e) => setDetail(e.target.value)} />
      <label className="mt-2 block text-xs text-vault-muted">{t.disputeAmountLabel}
        <input className={inputCls + " mt-1"} inputMode="numeric" value={part} onChange={(e) => setPart(e.target.value.replace(/[^0-9]/g, ""))} />
      </label>
      <button onClick={report} disabled={busy || done} className={`${ghostBtn} mt-2 w-full`}>
        {done ? `✓ ${t.disputeSuccess}` : busy ? t.reporting : t.reportButton}
      </button>
      {msg && <p className="mt-2 text-sm leading-relaxed text-vault-muted">{msg}</p>}
    </div>
  );
}

export function WeeklyCapForm({ currentCap, t }: { currentCap: number; t: RetailerStrings }) {
  const router = useRouter();
  const [value, setValue] = useState(String(currentCap));
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const cap = parseTakaInput(value);
    if (!Number.isSafeInteger(cap) || cap < 0) return;
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/retailer/cap", {
      method: "POST",
      headers: { ...csrfHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ weeklyCap: cap }),
    });
    const data = await res.json();
    // Success line localised here — the API answers in English (see
    // ConfirmForm above; errors still show server words).
    setMsg(res.ok ? `✓ ${fill(t.capSuccess, { cap: formatTaka(cap) })}` : `✕ ${retailerError(t, data.error)}`);
    setBusy(false);
    if (res.ok) router.refresh();
  }

  return (
    <div className="mt-3">
      <p className="text-xs uppercase tracking-wider text-vault-muted">{t.capHeading}</p>
      <p className="mt-2 text-sm leading-relaxed text-vault-muted">
        {fill(t.capBody, { cap: formatTaka(currentCap) })}
      </p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <input
          className={inputCls}
          type="number"
          min="1"
          step="1"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-label={t.capLabel}
        />
        <span className="self-center text-sm text-vault-muted">{t.perWeek}</span>
      </div>
      <button
        onClick={save}
        disabled={busy || !Number.isFinite(parseTakaInput(value)) || parseTakaInput(value) <= 0}
        className={`${goldBtn} mt-2 w-full`}
      >
        {busy ? t.savingCap : t.saveCapButton}
      </button>
      {(!Number.isFinite(parseTakaInput(value)) || parseTakaInput(value) <= 0) && !busy && (
        <p className="mt-2 text-xs text-vault-muted">{t.capHint}</p>
      )}
      {msg && <p className="mt-2 text-sm leading-relaxed text-vault-muted">{msg}</p>}
    </div>
  );
}
