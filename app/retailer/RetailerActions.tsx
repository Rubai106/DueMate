"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { fill, retailerError, type RetailerStrings } from "@/lib/retailer-i18n";
// v0.16.0, P2 batch, audit J-P2-02: the input + button atoms live in
// the shared module now — this file used to carry its own copies in
// the old navy/gold tokens.
import { inputCls, goldBtn, ghostBtn } from "@/lib/ui";
import { formatTaka, parseTakaInput } from "@/lib/format";
import { csrfHeaders } from "@/lib/csrf-client";

// v0.28.0: phone first — 48px fields and buttons, a visible label on every
// field, one heading size, and results in green or red beside the button.
const headCls = "text-base font-semibold text-vault-ink";
const labelCls = "block text-sm font-medium";
const resultCls = (ok: boolean) => `mt-2 text-sm font-medium leading-relaxed ${ok ? "text-accent" : "text-[#a1261b]"}`;

export function ConfirmForm({ invoiceId, amount, balanceVersion, t, alreadyConfirmed = false }: { invoiceId: number; amount: number; balanceVersion:number; t: RetailerStrings; alreadyConfirmed?: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState(String(amount));
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [msgKind, setMsgKind] = useState<"success"|"error"|"connection"|null>(null);
  const [busy, setBusy] = useState(false);
  // v0.27.2 (P2): seeded from the server record, so after a refresh
  // the confirmation still shows as confirmed (the inline line
  // already persisted; the button used to offer confirming again).
  const [confirmed, setConfirmed] = useState(alreadyConfirmed);

  async function confirm() {
    if (confirmed) return;
    // Confirming means agreeing the exact remaining balance — an
    // amount above (or below) it is refused by the server, so say
    // which field is wrong here, in the page's language, instead of
    // after a round trip.
    if (parseTakaInput(value) !== amount) {
      setMsgKind("error"); setMsg("confirm amount must match the remaining balance");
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
    setMsgKind(res.ok ? "success" : "error"); setMsg(res.ok ? null : data.error);
    if (res.ok) { setConfirmed(true); router.refresh(); }
    } catch { setMsgKind("connection"); setMsg(null); }
    finally { setBusy(false); }
  }

  return (
    <div>
      <p className={headCls}>{t.confirmHeading}</p>
      <p className="mt-1 text-sm leading-relaxed text-vault-muted">{t.confirmFootnote}</p>
      {!confirmed && <div className="mt-3 grid grid-cols-2 gap-2">
        <label className={labelCls}>{t.amountLabel}<input className={inputCls + " mt-1 min-h-12"} type="number" inputMode="numeric" min="1" max={amount} value={value} onChange={(e) => setValue(e.target.value)} /></label>
        <label className={labelCls}>{t.notePlaceholder}<input className={inputCls + " mt-1 min-h-12"} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      </div>}
      <button type="button" onClick={confirm} disabled={busy || confirmed || !parseTakaInput(value)} className={`${goldBtn} mt-3 min-h-12 w-full disabled:text-vault-muted`}>
        {confirmed ? `✓ ${t.confirmSuccess}` : busy ? t.confirming : fill(t.confirmButton, { amount: formatTaka(parseTakaInput(value) || 0) })}
      </button>
      {!parseTakaInput(value) && !busy && (
        <p className="mt-2 text-sm text-vault-muted">{t.amountHint}</p>
      )}
      {msgKind && <p role="status" className={msgKind==="success" ? "sr-only" : resultCls(false)}>{msgKind==="success" ? `✓ ${t.confirmSuccess}` : msgKind==="connection" ? t.connectionError : `✕ ${retailerError(t, msg)}`}</p>}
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
  const [msgKind, setMsgKind] = useState<"success"|"error"|null>(null);
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/retailer/delete-calls", { headers: csrfHeaders(), method: "POST" });
    const data = await res.json().catch(() => ({}));
    // Success line localised here — the API answers in English (see
    // ConfirmForm above for why; errors still show server words).
    setMsgKind(res.ok ? "success" : "error"); setMsg(res.ok ? null : data.error);
    setBusy(false);
    setArmed(false);
  }

  return (
    <div className="text-sm">
      <p className="font-semibold">{t.deleteHeading}</p>
      <p className="mt-1 leading-relaxed text-vault-muted">
        {t.deleteBody}
      </p>
      {!armed ? (
        <button type="button" onClick={() => setArmed(true)} className={`${ghostBtn} mt-3 min-h-12 w-full`}>
          {t.deleteButton}
        </button>
      ) : (
        <button type="button" onClick={remove} disabled={busy} className={`${ghostBtn} mt-3 min-h-12 w-full border-[#b3261e] text-[#a1261b]`}>
          {busy ? t.deleting : t.deleteConfirmButton}
        </button>
      )}
      {msgKind && <p role="status" className={resultCls(msgKind==="success")}>{msgKind==="success" ? `✓ ${t.deleteSuccess}` : `✕ ${retailerError(t, msg, t.deleteError)}`}</p>}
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
export function ConsentGrantForm({ t, alreadyGranted, source = null, disclosure }: {
  t: RetailerStrings; alreadyGranted: boolean;
  /** Where the recorded grant came from, so the label never claims
   *  the retailer tapped here when staff attested it in person. */
  source?: "link" | "in-person" | "phone" | null;
  /** Who may call and where this choice is kept — read before choosing. */
  disclosure?: string;
}) {
  const [granted, setGranted] = useState(alreadyGranted);
  const [grantedSource, setGrantedSource] = useState(source);
  const [armed, setArmed] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [msgKind, setMsgKind] = useState<"granted"|"stopped"|"error"|null>(null);
  const [busy, setBusy] = useState(false);

  async function grant() {
    // Withdrawing is two taps, like deleting transcripts: the first
    // arms it and says what happens, the second withdraws.
    if (granted && !armed) { setArmed(true); setMsg(null); return; }
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/retailer/consent", { headers: {...csrfHeaders(),"Content-Type":"application/json"}, method: "POST",body:JSON.stringify({allowed:!granted}) });
    const data = await res.json().catch(() => ({}));
    setMsgKind(res.ok ? (granted ? "stopped" : "granted") : "error"); setMsg(res.ok ? null : data.error);
    setBusy(false);
    setArmed(false);
    if (res.ok) { setGrantedSource(granted ? null : "link"); setGranted(!granted); }
  }

  const grantedText = grantedSource === "link" ? t.consentGrantedLink
    : grantedSource === "in-person" || grantedSource === "phone"
      ? fill(t.consentGrantedAttested, { how: grantedSource === "in-person" ? t.consentHowInPerson : t.consentHowPhone })
      : t.consentGranted;
  return (
    <div>
      <h2 className={headCls}>{t.consentHeading}</h2>
      {disclosure && <p className="mt-1 text-sm leading-relaxed text-vault-muted">{disclosure}</p>}
      <p className="mt-2 text-sm leading-relaxed">
        {granted ? grantedText : t.consentBody}
      </p>
      {/* Giving permission is a choice, never the page's main action, so
          neither state is the filled button. */}
      <button type="button" onClick={grant} disabled={busy} className={`${ghostBtn} mt-3 min-h-12 w-full ${granted ? "" : "border-vault-gold text-vault-gold"}`}>
        {busy ? t.consenting : granted ? (armed ? t.consentWithdrawConfirmButton : t.consentWithdrawButton) : t.consentButton}
      </button>
      {msgKind && <p role="status" className={resultCls(msgKind!=="error")}>{msgKind==="granted" ? `✓ ${t.consentSuccess}` : msgKind==="stopped" ? t.consentStopped : `✕ ${retailerError(t, msg, t.consentError)}`}</p>}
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
    <div>
      <p className={headCls}>{t.payHeading}</p>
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
      <label className={labelCls + " mt-3"}>{t.payAmountLabel}
      <span className="flex items-center gap-3">
        <input
          className={inputCls + " mt-1 min-h-12 max-w-[12rem]"}
          type="text"
          inputMode="numeric"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <span className="text-sm font-normal text-vault-muted">{fill(t.ofTotal, { amount: formatTaka(amount) })}</span>
      </span></label>
      <button
        type="button"
        onClick={pay}
        disabled={
          busy ||
          (() => {
            const payAmount = parseTakaInput(value);
            return !Number.isFinite(payAmount) || payAmount < 1 || payAmount > remaining;
          })()
        }
        className="mt-3 min-h-12 w-full rounded-lg bg-[#d10f63] px-5 py-2.5 text-sm font-bold text-white transition-colors hover:bg-[#c0105e] disabled:cursor-not-allowed disabled:bg-black/[0.06] disabled:text-vault-muted/60"
      >
        {busy ? t.openingBkash : fill(t.payButton, { amount: formatTaka(parseTakaInput(value) || 0) })}
      </button>
      {(() => {
        const payAmount = parseTakaInput(value);
        return (!Number.isFinite(payAmount) || payAmount < 1 || payAmount > remaining) && !busy ? (
          <p className="mt-2 text-sm text-vault-muted">{fill(t.payAmountHint, { remaining: formatTaka(remaining) })}</p>
        ) : null;
      })()}
      {msg && <p role="alert" className={resultCls(false)}>{msg}</p>}
    </div>
  );
}

export function DisputeForm({ invoiceId, invoiceNumber, remaining, t }: { invoiceId: number; invoiceNumber?: string; remaining?: number; t: RetailerStrings }) {
  // v0.26.0 — review and confirm. A dispute used to open on one tap,
  // pre-filled with "Wrong charge" and the whole bill. Now nothing is
  // pre-chosen: the retailer picks the problem, says whole or part (and
  // types the part), explains in their words, then sees a summary and
  // must press Confirm. The server refuses anything without that
  // explicit confirmation (app/api/retailer/dispute/route.ts).
  const router = useRouter();
  const [category, setCategory] = useState("");
  const [scope, setScope] = useState<"" | "whole" | "part">("");
  const [detail, setDetail] = useState("");
  const [part, setPart] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [review, setReview] = useState(false);
  const requestKey = useRef(globalThis.crypto?.randomUUID?.() ?? String(Date.now()));
  const max = remaining ?? 0;
  const partAmount = scope === "part" ? parseTakaInput(part) : null;
  const amount = scope === "whole" ? max : partAmount;

  function check(): string | null {
    if (!category) return t.disputeNeedType;
    if (!scope) return t.disputeNeedScope;
    if (scope === "part" && (partAmount === null || !Number.isSafeInteger(partAmount) || partAmount <= 0))
      return fill(t.disputeNeedAmount, { amount: formatTaka(max) });
    if (scope === "part" && remaining !== undefined && partAmount !== null && partAmount > remaining) return retailerError(t, "disputed amount exceeds the remaining balance");
    if (detail.trim().length < 4) return t.disputeNeedDetail;
    return null;
  }

  async function send() {
    if (done || busy) return;
    const problem = check();
    if (problem) { setMsg(`✕ ${problem}`); setReview(false); return; }
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/retailer/dispute", {
        method: "POST",
        headers: { ...csrfHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ invoiceId, category, reason: detail.trim(), scope, disputedAmount: scope === "part" ? partAmount : null,
          confirmed: true, requestKey: requestKey.current }),
      });
      const data = await res.json().catch(() => ({}));
      setMsg(res.ok ? `✓ ${t.disputeSuccess}` : `✕ ${retailerError(t, data.error)}`);
      if (res.ok) { setDone(true); router.refresh(); }
    } catch {
      setMsg(`✕ ${retailerError(t, "network")}`);
    } finally { setBusy(false); }
  }

  if (review && !done) {
    return (
      <div className="text-sm" role="group" aria-label={t.disputeReviewHeading}>
        <p className={headCls}>{t.disputeReviewHeading}</p>
        <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
          <dt className="text-vault-muted">{t.disputeInvoiceLabel}</dt><dd className="font-mono">{invoiceNumber ?? `#${invoiceId}`}</dd>
          <dt className="text-vault-muted">{t.disputeAmountRow}</dt><dd className="font-semibold">{formatTaka(amount ?? 0)}{scope === "whole" ? ` (${t.disputeScopeWhole.replace(/\s*\(\{amount\}\)/, "")})` : ""}</dd>
          <dt className="text-vault-muted">{t.disputeTypeRow}</dt><dd>{t.disputeLabels[category] ?? category}</dd>
          <dt className="text-vault-muted">{t.disputeReasonRow}</dt><dd className="[overflow-wrap:anywhere]">“{detail.trim()}”</dd>
        </dl>
        <p className="mt-3 rounded-lg border border-[#ecd894] bg-[#fdf6e2] px-3 py-2 leading-relaxed text-[#5c4200]">{t.disputeReviewNote}</p>
        <div className="mt-3 grid gap-2">
          <button type="button" onClick={send} disabled={busy || done} className={`${goldBtn} min-h-12 w-full`}>{busy ? t.reporting : t.disputeConfirm}</button>
          <button type="button" onClick={() => { setReview(false); setMsg(null); }} disabled={busy} className={`${ghostBtn} min-h-12 w-full`}>{t.disputeBack}</button>
        </div>
        {msg && <p role="alert" className={resultCls(false)}>{msg}</p>}
      </div>
    );
  }

  return (
    <div>
      <p className={headCls}>{t.disputeHeading}</p>
      {done ? <p role="status" className="mt-2 text-sm font-semibold text-accent">✓ {t.disputeSuccess}</p> : <>
      <select aria-label={t.disputeChooseType} className={inputCls + " mt-3 min-h-12"} value={category} onChange={(e) => setCategory(e.target.value)}>
        <option value="" className="text-black">{t.disputeChooseType}</option>
        {Object.entries(t.disputeLabels).map(([v, l]) => (
          <option key={v} value={v} className="text-black">{l}</option>
        ))}
      </select>
      <fieldset className="mt-3 grid gap-2 text-sm">
        <legend className="mb-1 font-medium">{t.disputeAmountRow}</legend>
        <label className="flex min-h-12 items-center gap-3 rounded-lg border border-hairline bg-surface px-3 py-2">
          <input type="radio" name={`scope-${invoiceId}`} checked={scope === "whole"} onChange={() => setScope("whole")} className="h-5 w-5 shrink-0 accent-vault-gold" />
          {fill(t.disputeScopeWhole, { amount: formatTaka(max) })}
        </label>
        <label className="flex min-h-12 items-center gap-3 rounded-lg border border-hairline bg-surface px-3 py-2">
          <input type="radio" name={`scope-${invoiceId}`} checked={scope === "part"} onChange={() => setScope("part")} className="h-5 w-5 shrink-0 accent-vault-gold" />
          {t.disputeScopePart}
        </label>
      </fieldset>
      {scope === "part" && (
        <label className={labelCls + " mt-3"}>{t.disputeAmountRow} (৳)
          <input className={inputCls + " mt-1 min-h-12"} inputMode="numeric" value={part} onChange={(e) => setPart(e.target.value.replace(/[^0-9০-৯]/g, ""))} />
        </label>
      )}
      <label className={labelCls + " mt-3"}>{t.disputeDetailLabel}
        <input className={inputCls + " mt-1 min-h-12"} placeholder={t.disputePlaceholder} value={detail} onChange={(e) => setDetail(e.target.value)} maxLength={300} />
      </label>
      <button type="button" onClick={() => { const p = check(); if (p) { setMsg(`✕ ${p}`); return; } setMsg(null); setReview(true); }}
        className={`${goldBtn} mt-3 min-h-12 w-full`}>{t.disputeReview}</button>
      </>}
      {msg && !done && <p role="alert" className={resultCls(false)}>{msg}</p>}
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
    <div className="text-sm">
      <p className="font-semibold">{t.capHeading}</p>
      <p className="mt-1 leading-relaxed text-vault-muted">
        {fill(t.capBody, { cap: formatTaka(currentCap) })}
      </p>
      <label className={labelCls + " mt-3"}>{t.capLabel}
      <span className="flex items-center gap-3">
        <input
          className={inputCls + " mt-1 min-h-12 max-w-[12rem]"}
          type="number"
          inputMode="numeric"
          min="1"
          step="1"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <span className="font-normal text-vault-muted">{t.perWeek}</span>
      </span></label>
      <button
        type="button"
        onClick={save}
        disabled={busy || !Number.isFinite(parseTakaInput(value)) || parseTakaInput(value) <= 0}
        className={`${ghostBtn} mt-3 min-h-12 w-full`}
      >
        {busy ? t.savingCap : t.saveCapButton}
      </button>
      {(!Number.isFinite(parseTakaInput(value)) || parseTakaInput(value) <= 0) && !busy && (
        <p className="mt-2 text-vault-muted">{t.capHint}</p>
      )}
      {msg && <p role="status" className={resultCls(msg.startsWith("✓"))}>{msg}</p>}
    </div>
  );
}
