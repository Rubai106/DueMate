"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { fairnessDates, addDaysISO, MAX_PROMISE_DAYS_AHEAD, type PromiseOption } from "@/lib/rules";
import { formatDateBD, formatDateLongBD, defaultPromiseDateISO } from "@/lib/dates";
// v0.16.0, P2 batch, audit J-P2-02: the input + button atoms
// live in the shared module now — this file used to carry its
// own copies.
import { inputCls, goldBtn, ghostBtn } from "@/lib/ui";
import { formatTaka, parseTakaInput } from "@/lib/format";
import DateInput from "./DateInput";
import { csrfHeaders } from "@/lib/csrf-client";
import { applyDeliveryShift, type DeliveryShiftDetail } from "@/lib/delivery-shift";


export interface LockOption {
 invoiceId: number;
 number: string;
 shopName: string;
}
export interface LockedPromise {
 id: number;
 label: string;
 promisedDate: string;
 /** Still owed on the invoice; 0 means paid, so closing early is fine. */
 outstanding?: number;
 originalPromisedDate?: string | null;
 deliveryLateDays: number;
 /** v0.28.0 (F8): verified money behind this promise, and its amount.
  *  Left out while the promise cannot be closed yet; the server checks. */
 covered?: number;
 amount?: number;
 /** v0.28.0 (F9): the date passed unpaid; only a delivery can be recorded. */
 expired?: boolean;
 // The shop's delivery rule (days shifted per late day, max shift).
 ruleShiftPerLateDay: number;
 ruleMaxShiftDays: number;
}

// v0.28.0: flat groups separated by a line — this panel already sits in a card.
const blockCls = "text-left";
const blockTitle = "block text-sm font-semibold text-vault-ink";
const fieldCls = "block text-sm font-medium";


/** Instalment display (v0.11.16, review P1 item 4 decision — label
 *  only; v0.14.0, Batch 3, audit J-P1-02: the plan is now STORED
 *  when the first instalment locks — see lib/db.ts
 *  instalment_plans — and shown on the Promises page; this label
 *  still says the same thing, now pointing at where the plan
 *  lives): for an instalment option, what is still to arrange after
 *  the first instalment is locked. The option's `amounts` sum to the
 *  outstanding balance, so the remainder is exact — and it is never
 *  a locked promise, only the schedule. Null for non-instalment
 *  options. */
export function instalmentStillToArrange(o: PromiseOption): {
  first: number;
  remaining: number;
  count: number;
} | null {
  if (!o.installments || o.installments.amounts.length < 2) return null;
  const total = o.installments.amounts.reduce((s, n) => s + n, 0);
  return {
    first: o.installments.amounts[0],
    remaining: total - o.installments.amounts[0],
    count: o.installments.count,
  };
}

export default function PromisePanel({
 lockOptions,
 lockedPromises,
 showPropose = true,
}: {
 lockOptions: LockOption[];
 lockedPromises: LockedPromise[];
 /** v0.25.0: proposals are recorded from a follow-up conversation; the
  *  Commitments page shows only deliveries and closing. */
 showPropose?: boolean;
}) {
 const router = useRouter();
 const [, startTransition] = useTransition();
 const refresh = () => startTransition(() => router.refresh());
 const [invId, setInvId] = useState(lockOptions[0]?.invoiceId ?? 0);
 const [amount, setAmount] = useState("");
 const [date, setDate] = useState(() => defaultPromiseDateISO());
 const [verdict, setVerdict] = useState<{ ok: boolean; text: string } | null>(null);
 const [busy, setBusy] = useState(false);
 // Privacy-safe offers for the selected invoice, computed on the server
 // (the screen never sees the cap). Fetched when the invoice changes and
 // refreshed from every lock answer.
 const [options, setOptions] = useState<PromiseOption[]>([]);
 // A failed options fetch is VISIBLE (v0.11.16, review item 7):
 // the old empty catch swallowed it and the offers simply
 // never appeared, with no way to tell why.
 const [optionsError, setOptionsError] = useState<string | null>(null);

 // Selections must survive router.refresh(): fall back to the first valid
 // option when the chosen invoice/promise has since settled or closed.
 const selInvId = lockOptions.some((o) => o.invoiceId === invId) ? invId : (lockOptions[0]?.invoiceId ?? 0);

 const [promiseId, setPromiseId] = useState(lockedPromises[0]?.id ?? 0);
 const selPromiseId = lockedPromises.some((p) => p.id === promiseId) ? promiseId : (lockedPromises[0]?.id ?? 0);
 // v0.27.2 (P1): a recorded late delivery updates these panels from
 // the confirm answer itself, immediately — the live E2E showed the
 // server refresh landing late (or not at all), leaving "on time /
 // shift 0" and the old close-out date on screen until a manual
 // refresh. The override holds until the refreshed props catch up
 // (same promised date + late days), then the props win again.
 const [shiftOverrides, setShiftOverrides] = useState<Record<number, DeliveryShiftDetail>>({});
 const rawProm = lockedPromises.find((p) => p.id === selPromiseId);
 const prom = rawProm ? applyDeliveryShift(rawProm, shiftOverrides[rawProm.id]) : rawProm;
 // The delay is DERIVED from a confirmed delivery record (v0.11.0,
 // Phase 2 item 2e): late days = actual delivery date minus the agreed
 // date, floored at 0. There is no days slider any more — nobody types
 // a lateness. The shift shown here is computed from the lateness the
 // server stored when the delay was applied, under the shop's rule.
 const days = prom?.deliveryLateDays ?? 0;
 // Base = original promised date, adjusted = locked date (v0.23.9):
 // promisedDate already carries the shift once a delivery moved it.
 const fairness = prom ? fairnessDates({
   promisedDate: prom.promisedDate,
   originalPromisedDate: prom.originalPromisedDate,
   deliveryLateDays: days,
   rule: { shiftPerLateDay: prom.ruleShiftPerLateDay, maxShiftDays: prom.ruleMaxShiftDays },
 }) : null;
 const shiftDays = fairness?.shiftDays ?? 0;
 const shifted = fairness?.adjusted ?? "";
 // Closing early would mark a commitment kept or broken before its day
 // while money is still owed — neither is true yet. Kept/Broken stay
 // disabled until the promised date arrives, or the bill is paid.
 const todayDhaka = (() => {
   const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
   const get = (t: string) => parts.find((x) => x.type === t)?.value ?? "";
   return `${get("year")}-${get("month")}-${get("day")}`;
 })();
 const closeDueDate = shifted || prom?.promisedDate || "";
 const closeTooEarly = !!prom && closeDueDate > todayDhaka && (prom.outstanding ?? 1) > 0;

 // v0.28.0 (F8): the server refuses "kept" without verified money behind it.
 const missing = prom && prom.covered !== undefined ? Math.max(0, (prom.amount ?? 0) - prom.covered) : 0;

 // v0.24.0: one request key per (invoice, amount, date) in this session,
 // so a double-click or retry records the proposal once.
 const [requestKeys]=useState(()=>new Map<string,string>());
 const keyFor=(k:string)=>{ if(!requestKeys.has(k)) requestKeys.set(k,globalThis.crypto.randomUUID()); return requestKeys.get(k)!; };
 async function lockWith(lockAmount: number, lockDate: string) {
 setBusy(true);
 setVerdict(null);
 try {
 const res = await fetch("/api/promises", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({ invoiceId: selInvId, amount: lockAmount, promisedDate: lockDate,idempotencyKey: keyFor(`${selInvId}-${lockAmount}-${lockDate}`) }),
 });
 const data = await res.json().catch(() => ({}));
 if (Array.isArray(data.options)) setOptions(data.options);
 setVerdict(
 res.ok
 ? { ok: true, text: `✓ Proposal recorded — it passes every Lock check. It becomes a commitment only when the retailer confirms it on their bill link, or staff record the retailer's answer in person with the retailer present (staff-attested).` }
 : { ok: false, text: `✕ Blocked — ${data.error ?? "the Lock refused these terms"}. Try a smaller amount or a later date.` }
 );
 if (res.ok) setAmount("");
 } catch {
 // Network failure (v0.11.16, review item 7): say so plainly
 // instead of leaving the button spinning — the finally below
 // re-enables the controls so the user can retry.
 setVerdict({ ok: false, text: "✕ Couldn't reach the server — check the connection and try again." });
 } finally {
 setBusy(false);
 }
 refresh();
 }

 async function lock() {
 await lockWith(parseTakaInput(amount), date);
 }

 // Offers for the selected invoice, fetched when the selection changes.
 useEffect(() => {
 if (!selInvId) return;
 let cancelled = false;
 async function load() {
 setOptionsError(null);
 try {
 const r = await fetch(`/api/promises?invoiceId=${selInvId}`);
 if (!r.ok) throw new Error(`the server answered ${r.status}`);
 const data = await r.json();
 if (!cancelled && data && Array.isArray(data.options)) setOptions(data.options);
 } catch {
 if (!cancelled) {
 setOptions([]);
 setOptionsError("Couldn't load the ways to pay — check the connection and retry.");
 }
 }
 }
 void load();
 return () => {
 cancelled = true;
 };
 }, [selInvId]);

 const [closeMsg, setCloseMsg] = useState<{ ok: boolean; text: string } | null>(null);
 // v0.28.0: closing and recording wait for the server, so a double tap
 // cannot send twice.
 const [closing, setClosing] = useState<"KEPT" | "BROKEN" | null>(null);
 const [recording, setRecording] = useState(false);

 // The table beside this panel picks a commitment (ConfirmedCommitments);
 // choosing one here marks its row there.
 useEffect(() => {
 const onPick = (e: Event) => { setPromiseId((e as CustomEvent<number>).detail); setCloseMsg(null); setDeliveryMsg(null); setDelayMsg(null); };
 window.addEventListener("duemate:pick-commitment", onPick);
 return () => window.removeEventListener("duemate:pick-commitment", onPick);
 }, []);

 async function closeOut(outcome: "KEPT" | "BROKEN") {
 if (closing) return;
 setClosing(outcome);
 setCloseMsg(null);
 try {
 const res = await fetch("/api/promises/close", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({ promiseId: selPromiseId, outcome }),
 });
 const data = await res.json().catch(() => ({}));
 setCloseMsg({ ok: res.ok, text: res.ok ? data.message : (data.error ?? "Couldn't close this promise.") });
 } catch {
 setCloseMsg({ ok: false, text: "Couldn't reach the server — check the connection and try again." });
 } finally {
 setClosing(null);
 }
 refresh();
 }

 const [deliveryDate, setDeliveryDate] = useState("");
 const [previousDeliveryId,setPreviousDeliveryId]=useState<number|undefined>();
 const [partial,setPartial]=useState(false);
 const [expectedDeliveryDate, setExpectedDeliveryDate] = useState("");
 const [products, setProducts] = useState("");
 const [price, setPrice] = useState("");
 // Delivery evidence (v0.15.0, Batch 4, audit J-P1-11): a REQUIRED
 // structured note — what, how many, in what condition — plus an
 // evidence type. A photo delivery additionally carries a PNG photo,
 // uploaded right after the delivery is recorded.
 const [evidenceWhat, setEvidenceWhat] = useState("");
 const [evidenceQty, setEvidenceQty] = useState("");
 const [evidenceCondition, setEvidenceCondition] = useState("");
 const [evidenceType, setEvidenceType] = useState<"note" | "photo">("note");
 const [evidencePhoto, setEvidencePhoto] = useState<File | null>(null);
 const [deliveryMsg, setDeliveryMsg] = useState<string | null>(null);
 // The shift applied by the confirm call itself (v0.11.8, gap 1):
 // recording a delivery with an agreed date moves the due date in
 // that same call — there is no second "apply delay" step any more.
 // The old manual button is gone; /api/promises/delay stays as an
 // API for deliveries recorded before the auto-shift existed.
 const [delayMsg, setDelayMsg] = useState<string | null>(null);

 async function recordDelivery() {
 if (!prom) return;
 const noteReady = evidenceWhat.trim() && evidenceQty.trim() && evidenceCondition.trim();
 if (!noteReady) {
 setDeliveryMsg("✕ Evidence is required — say what was delivered, how many, and in what condition.");
 return;
 }
 if (evidenceType === "photo" && !evidencePhoto) {
 setDeliveryMsg("✕ Attach the PNG photo for this delivery.");
 return;
 }
 if (recording) return;
 setRecording(true);
 setDeliveryMsg(null);
 try {
 const res = await fetch("/api/deliveries/confirm", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({
 promiseId: prom.id,
 deliveryDate,
 expectedDeliveryDate: expectedDeliveryDate || undefined,previousDeliveryId,partial,
 products,
 price: parseTakaInput(price),
 evidenceNote: { what: evidenceWhat.trim(), qty: evidenceQty.trim(), condition: evidenceCondition.trim() },
 evidenceType,
 }),
 });
 const data = await res.json().catch(() => ({}));
 if (!res.ok) {
 if(data.previousDeliveryId)setPreviousDeliveryId(data.previousDeliveryId);
 setDeliveryMsg(`✕ ${data.error ?? "Couldn't record this delivery."}`);
 return;
 }
 let photoNote = "";
 if (evidenceType === "photo" && evidencePhoto) {
 const form = new FormData();
 form.append("photo", evidencePhoto);
 const photoRes = await fetch(`/api/deliveries/${data.id}/photo`, { headers: csrfHeaders(), method: "POST", body: form });
 const photoData = await photoRes.json().catch(() => ({}));
 photoNote = photoRes.ok ? " Photo evidence attached." : ` Photo NOT attached: ${photoData.error ?? "upload failed"} — the delivery is recorded without its photo.`;
 }
 setPreviousDeliveryId(data.id);
 setDeliveryMsg(`✓ ${data.message}${photoNote}`);
 if (res.ok) {
 // The confirm call already moved the due date when the delivery
 // had an agreed date — say so plainly, with the new date.
 if (data.collectionHold || data.shift?.collectionHold) {
 setDeliveryMsg("Collection paused. The retailer can choose a new date after delivery review.");
 } else if (data.shift) {
 const s = data.shift as { daysLate: number; shiftDays: number; effectiveDate: string; originalDate?: string; originalDueDate?: string; effectiveDueDate?: string };
 // Immediate state (v0.27.2): two-way record + close-out read the
 // override; the confirmed list (a sibling) hears the same event.
 const applied: DeliveryShiftDetail = { promiseId: prom.id, promisedDate: s.effectiveDate, originalPromisedDate: s.originalDate ?? prom.originalPromisedDate ?? prom.promisedDate, deliveryLateDays: s.daysLate };
 setShiftOverrides((prev) => ({ ...prev, [prom.id]: applied }));
 window.dispatchEvent(new CustomEvent("duemate:delivery-shift", { detail: applied }));
 setDelayMsg((
 s.shiftDays > 0
 ? `✓ Delivery was ${s.daysLate} ${s.daysLate === 1 ? "day" : "days"} late — payment date moved to ${formatDateLongBD(s.effectiveDate)}.`
 : `✓ Delivery was on time — payment date stays ${formatDateLongBD(s.effectiveDate)}.` ) + (s.shiftDays > 0 && s.originalDueDate && s.effectiveDueDate ? ` Invoice due date also moved ${formatDateLongBD(s.originalDueDate)} → ${formatDateLongBD(s.effectiveDueDate)} under the same late-delivery rule.` : "")
 );
 } else {
 setDelayMsg("No agreed delivery date was given, so the payment date did not move.");
 }
 setDeliveryDate("");
 setExpectedDeliveryDate("");
 setProducts("");
 setPrice("");
 setEvidenceWhat("");
 setEvidenceQty("");
 setEvidenceCondition("");
 setEvidencePhoto(null);
 }
 } catch {
 setDeliveryMsg("✕ Couldn't reach the server — check the connection and try again.");
 } finally {
 setRecording(false);
 }
 refresh();
 }

 const deliveryIncomplete = !deliveryDate || !products || !evidenceWhat.trim() || !evidenceQty.trim() || !evidenceCondition.trim() || (evidenceType === "photo" && !evidencePhoto);

 return (
 <div className="grid gap-4">
 {lockedPromises.length > 0 && (
 <label className={fieldCls + " max-w-xl"}>
 Which promise?
 <span className="sr-only"> — delivery and closing below act on this one</span>
 <select id="commitment-pick" className={inputCls + " mt-1"} value={selPromiseId} onChange={(e) => window.dispatchEvent(new CustomEvent("duemate:pick-commitment", { detail: Number(e.target.value) }))}>
 {lockedPromises.map((p) => (
 <option key={p.id} value={p.id} className="text-black">{p.label}{p.expired ? " · date passed" : ""}</option>
 ))}
 </select>
 </label>
 )}
 <div className={"grid items-start gap-4 " + (showPropose ? "lg:grid-cols-3" : "")}>
 {showPropose && (<div className={blockCls}>
 <span className={blockTitle}>Propose terms (Promise Lock)</span>
 {lockOptions.length === 0 ? (
 <p className="mt-3 text-sm text-vault-muted">No open invoices.</p>
 ) : (
 <>
 {/* v0.16.0, P2 batch, audit J-P2-04: the Lock privacy explanation
     lives once, in the Promises page intro above this panel — this
     paragraph repeated it. */}
 <label className="mt-4 block text-xs font-semibold text-vault-muted">
 Invoice to propose terms for
 <select className={inputCls + " mt-2"} value={selInvId} onChange={(e) => { setInvId(Number(e.target.value)); setVerdict(null); }}>
 {lockOptions.map((o) => (
 <option key={o.invoiceId} value={o.invoiceId} className="text-black">
 {o.number} — {o.shopName}
 </option>
 ))}
 </select>
 </label>
 <div className="mt-3 grid grid-cols-2 gap-2">
 <input className={inputCls} type="number" min="1" placeholder="Promise ৳" value={amount} onChange={(e) => setAmount(e.target.value)} />
 <DateInput className={inputCls} value={date} onChange={setDate} ariaLabel="Promise date" min={todayDhaka} max={addDaysISO(todayDhaka, MAX_PROMISE_DAYS_AHEAD)} />
 </div>
 <button onClick={lock} disabled={busy || !amount} className={`${goldBtn} mt-3 w-full`}>
 {busy ? "Checking the Lock…" : "Record proposal for the retailer to confirm"}
 </button>
 {!amount && !busy && (
 <p className="mt-2 text-xs leading-relaxed text-vault-muted">
 Enter an amount first — the button stays grey until there is one.
 </p>
 )}
 {optionsError && (
 <div className="mt-4 rounded-lg border border-red-300/40 bg-red-400/10 px-3 py-2">
 <p className="text-sm text-[#b3261e]">{optionsError}</p>
 <button
 onClick={() => { setOptionsError(null); setOptions([]); refresh(); }}
 className={`${ghostBtn} mt-1`}
 >
 Retry loading the ways to pay
 </button>
 </div>
 )}
 {options.length > 0 && (
 <div className="mt-4">
 <p className="text-xs text-vault-muted">Ways to pay that fit</p>
 <div className="mt-3 space-y-2">
 {options.map((o, i) => {
 const inst = instalmentStillToArrange(o);
 return (
 <button
 key={i}
 onClick={() => {
              if (o.amount === undefined) {
                setDate(o.date);
                setAmount("");
                setVerdict({
                  ok: true,
                  text: "Enter an amount for this partial payment, then record the proposal.",
                });
              } else {
                void lockWith(o.amount, o.date);
              }
            }}
 disabled={busy}
 className="w-full rounded-lg border border-vault-gold/40 bg-vault-gold/10 px-3 py-2 text-left text-sm font-semibold text-vault-goldsoft transition-colors hover:border-vault-gold hover:bg-vault-gold/20 disabled:cursor-not-allowed disabled:border-hairline disabled:bg-black/[0.06] disabled:text-vault-muted/60"
 >
 <span className="block">{o.label}</span>
            {o.needsAmount && (
              <span className="mt-1 block text-xs font-normal leading-relaxed text-vault-ink/70">
                You choose the amount - enter it above, then tap Record proposal for the retailer to confirm.
              </span>
            )}
 {inst && (
 <span className="mt-1 block text-xs font-normal leading-relaxed text-vault-ink/70">
 First instalment only — {formatTaka(inst.first)} is locked now; {formatTaka(inst.remaining)} still to arrange, not locked and not promised yet. The full plan is saved on the Promises page.
 </span>
 )}
 </button>
 );
 })}
 </div>
 <p className="mt-3 text-xs text-vault-muted">Tap one to lock it - a partial payment asks you to enter the amount first. Same check as above, no cap shown.</p>
 </div>
 )}
 {verdict && (
 <p className={`mt-3 text-sm leading-relaxed ${verdict.ok ? "text-accent" : "text-[#b3261e]"}`}>{verdict.text}</p>
 )}
 </>
 )}
 </div>)}

 {lockedPromises.length === 0 ? (
 <p className="text-sm text-vault-muted">No agreed promise to update.</p>
 ) : (<>
 {/* v0.28.0: the dates, then closing (the common action), then the
     delivery form behind one tap — it used to be 700px always open. */}
 <div className={blockCls}>
 {/* Lateness is never negative (v0.11.11, review item 15): with no
     recorded delay the line used to read "DELIVERY LATE BY —0DAYS".
     Zero days late is on time, and the line says so. */}
 <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
 <dt className="text-vault-muted">Promised</dt><dd className="text-right font-semibold">{fairness ? formatDateBD(fairness.promised) : ""}</dd>
 {shiftDays > 0 && (<><dt className="text-vault-muted">Adjusted</dt><dd className="text-right font-semibold text-vault-gold">{shifted ? formatDateBD(shifted) : ""}</dd></>)}
 <dt className="text-vault-muted">Delivery</dt><dd className="text-right">{days === 0 ? <>on time</> : <>late by <b>{days} {days === 1 ? "day" : "days"}</b></>}</dd>
 </dl>
 <p className="mt-1.5 text-xs text-vault-muted">From the delivery record, never typed in. A late delivery moves the date {prom?.ruleShiftPerLateDay} day{prom?.ruleShiftPerLateDay === 1 ? "" : "s"} per late day, at most {prom?.ruleMaxShiftDays}.</p>
 {delayMsg && <p role="status" className="mt-2 text-sm font-medium leading-relaxed text-accent">{delayMsg}</p>}
 </div>

 {prom?.expired ? (
 <p className="border-t border-hairline pt-4 text-sm">The date passed unpaid. If our delivery was late, record it here: the date moves, and the promise comes back when its new date is still ahead.</p>
 ) : (
 <div className={blockCls + " border-t border-hairline pt-4"}>
 <h3 className={blockTitle}>Did they pay?</h3>
 <div className="mt-2 flex gap-2">
 <button type="button" onClick={() => closeOut("KEPT")} disabled={closeTooEarly || missing > 0 || closing !== null} className={`${goldBtn} min-h-11 flex-1 whitespace-nowrap !px-3`}>
 {closing === "KEPT" ? "Saving…" : "Kept — issue receipt"}
 </button>
 <button type="button" onClick={() => closeOut("BROKEN")} disabled={closeTooEarly || closing !== null} className={`${ghostBtn} min-h-11`}>
 {closing === "BROKEN" ? "Saving…" : "Missed"}
 </button>
 </div>
 {!closeTooEarly && missing > 0 && (
 <p className="mt-2 text-xs leading-relaxed text-vault-muted">
 {formatTaka(missing)} of this promise has no verified payment behind it. Once the owner verifies the money, it is marked kept and the receipt is issued by itself.
 </p>
 )}
 {closeTooEarly && (
 <p className="mt-2 text-xs leading-relaxed text-vault-muted">
 Not due yet — this commitment is for {formatDateBD(closeDueDate)} and money is still owed. These buttons open on that date, or sooner if the bill is paid in full.
 </p>
 )}
 {closeMsg && <p role={closeMsg.ok ? "status" : "alert"} className={`mt-2 text-sm font-medium leading-relaxed ${closeMsg.ok ? "text-accent" : "text-[#b3261e]"}`}>{closeMsg.text}</p>}
 </div>
 )}

 <details className={blockCls + " group border-t border-hairline pt-2"}>
 <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between text-sm font-semibold text-vault-gold hover:text-vault-goldsoft [&::-webkit-details-marker]:hidden">Record a delivery<span aria-hidden="true" className="transition-transform group-open:rotate-90">›</span></summary>
 <div className="grid gap-3 pt-1">
 <label className={fieldCls}>Delivery date
 <DateInput className={inputCls + " mt-1"} value={deliveryDate} onChange={setDeliveryDate} ariaLabel="Delivery date" max={todayDhaka} quiet />
 </label>
 <label className={fieldCls}>Agreed delivery date <span className="font-normal text-vault-muted">(optional)</span>
 <DateInput className={inputCls + " mt-1"} value={expectedDeliveryDate} onChange={setExpectedDeliveryDate} ariaLabel="Agreed delivery date" quiet />
 <span className="mt-1 block text-xs font-normal text-vault-muted">Lateness is counted from this date.</span>
 </label>
 <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-vault-gold" checked={partial} onChange={e=>setPartial(e.target.checked)}/> Partial delivery · pause collection for review</label>
 <label className={fieldCls}>Products delivered
 <input className={inputCls + " mt-1"} placeholder="e.g. 20 cartons soap" value={products} onChange={(e) => setProducts(e.target.value)} />
 </label>
 <label className={fieldCls}>Price (৳) <span className="font-normal text-vault-muted">(optional)</span>
 <input className={inputCls + " mt-1"} type="number" min="0" value={price} onChange={(e) => setPrice(e.target.value)} />
 </label>
 {/* Delivery evidence (v0.15.0, Batch 4, audit J-P1-11): a REQUIRED
     structured note — what, how many, in what condition — plus a
     type. A photo delivery additionally carries a PNG photo. */}
 <fieldset className="grid gap-3 border-t border-hairline pt-3">
 <legend className="float-left mb-1 w-full text-sm font-semibold">Evidence — required</legend>
 <div className="flex gap-2" role="group" aria-label="Evidence type">
 <button type="button" onClick={() => setEvidenceType("note")} aria-pressed={evidenceType === "note"} className={`${ghostBtn} flex-1 ${evidenceType === "note" ? "border-vault-gold bg-accent-soft text-vault-ink" : ""}`}>Note</button>
 <button type="button" onClick={() => setEvidenceType("photo")} aria-pressed={evidenceType === "photo"} className={`${ghostBtn} flex-1 ${evidenceType === "photo" ? "border-vault-gold bg-accent-soft text-vault-ink" : ""}`}>Note + photo</button>
 </div>
 <label className={fieldCls}>What was delivered
 <input className={inputCls + " mt-1"} value={evidenceWhat} onChange={(e) => setEvidenceWhat(e.target.value)} />
 </label>
 <div className="grid grid-cols-2 gap-2">
 <label className={fieldCls}>How many
 <input className={inputCls + " mt-1"} placeholder="20 cartons" value={evidenceQty} onChange={(e) => setEvidenceQty(e.target.value)} />
 </label>
 <label className={fieldCls}>Condition
 <input className={inputCls + " mt-1"} placeholder="Good" value={evidenceCondition} onChange={(e) => setEvidenceCondition(e.target.value)} />
 </label>
 </div>
 {evidenceType === "photo" && (
 <label className={fieldCls}>Photo of the delivery (PNG, up to 5 MB)
 <input className={inputCls + " mt-1"} type="file" accept="image/png" onChange={(e) => setEvidencePhoto(e.target.files?.[0] ?? null)} />
 </label>
 )}
 </fieldset>
 <button type="button" onClick={recordDelivery} disabled={recording || deliveryIncomplete} className={`${ghostBtn} w-full`}>
 {recording ? "Saving…" : "Record delivery"}
 </button>
 {deliveryIncomplete && (
 <p className="text-xs leading-relaxed text-vault-muted">
 Enter the delivery date and the products first, then what was delivered, how many and its condition{evidenceType === "photo" ? ", and the photo" : ""}.
 </p>
 )}
 {deliveryMsg && <p role={deliveryMsg.startsWith("✕") ? "alert" : "status"} className={`text-sm font-medium leading-relaxed ${deliveryMsg.startsWith("✕") ? "text-[#b3261e]" : "text-accent"}`}>{deliveryMsg}</p>}
 </div>
 </details>
 </>)}
 </div>
 </div>
 );
}
