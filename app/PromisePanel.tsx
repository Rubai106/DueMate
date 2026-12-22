"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { fairnessDates, type PromiseOption } from "@/lib/rules";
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
 // The shop's delivery rule (days shifted per late day, max shift).
 ruleShiftPerLateDay: number;
 ruleMaxShiftDays: number;
}

const blockCls =
 "rounded-2xl border border-hairline bg-vault-panel p-5 text-left sm:p-6";
const blockTitle = "font-mono text-[11px] uppercase text-vault-muted";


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

 const [closeMsg, setCloseMsg] = useState<string | null>(null);

 async function closeOut(outcome: "KEPT" | "BROKEN") {
 try {
 const res = await fetch("/api/promises/close", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({ promiseId: selPromiseId, outcome }),
 });
 const data = await res.json().catch(() => ({}));
 setCloseMsg(res.ok ? data.message : (data.error ?? "Couldn't close this promise."));
 } catch {
 setCloseMsg("Couldn't reach the server — check the connection and try again.");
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
 }
 refresh();
 }

 return (
 <div className="grid gap-4">
 {lockedPromises.length > 0 && (
 <label className="block max-w-xl text-xs font-semibold text-vault-muted">
 Commitment — delivery and closing below act on this one
 <select className={inputCls + " mt-2"} value={selPromiseId} onChange={(e) => { setPromiseId(Number(e.target.value)); setCloseMsg(null); setDeliveryMsg(null); }}>
 {lockedPromises.map((p) => (
 <option key={p.id} value={p.id} className="text-black">{p.label}</option>
 ))}
 </select>
 </label>
 )}
 <div className={"grid items-start gap-4 sm:gap-5 " + (showPropose ? "lg:grid-cols-3" : "lg:grid-cols-2")}>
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
 <DateInput className={inputCls} value={date} onChange={setDate} ariaLabel="Promise date" />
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

 <div className={blockCls}>
 <span className={blockTitle}>Two-way promise</span>
 {lockedPromises.length === 0 ? (
 <p className="mt-3 text-sm text-vault-muted">No locked promises yet.</p>
 ) : (
 <>
 {/* Lateness is never negative (v0.11.11, review item 15): with no
     recorded delay the line used to read "DELIVERY LATE BY —0DAYS".
     Zero days late is on time, and the line says so. */}
 <p className="mt-4 text-xs text-vault-muted">
 {days === 0 ? (
 <>Delivery <b className="text-vault-ink">on time</b> (from the confirmed delivery record, never typed in)</>
 ) : (
 <>Delivery late by <b className="text-vault-ink">{days} {days === 1 ? "day" : "days"}</b> (from the confirmed delivery record, never typed in)</>
 )}
 </p>
 <div className="mt-3 flex flex-wrap gap-x-8 gap-y-2">
 <div><b className="block font-vault text-xl font-black">{fairness ? formatDateBD(fairness.promised) : ""}</b><span className="text-[10px] text-vault-muted">Promised</span></div>
 <div><b className="block font-vault text-xl font-black text-vault-gold">{shifted ? formatDateBD(shifted) : ""}</b><span className="text-[10px] text-vault-muted">Adjusted</span></div>
 <div><b className="block font-vault text-xl font-black">{shiftDays}d</b><span className="text-[10px] text-vault-muted">Shift ({prom?.ruleShiftPerLateDay}d per late day, max {prom?.ruleMaxShiftDays}d)</span></div>
 </div>
 {delayMsg && <p className="mt-3 text-sm leading-relaxed text-vault-ink/75">{delayMsg}</p>}

 <p className="mt-4 text-xs text-vault-muted">Record the delivery</p>
 <p className="mt-1 text-xs leading-relaxed text-vault-muted">
 The agreed delivery date is what lateness is measured against — actual date minus agreed date, early is never negative.
 </p>
 <div className="mt-3 grid grid-cols-2 gap-2">
 <DateInput className={inputCls} value={deliveryDate} onChange={setDeliveryDate} ariaLabel="Delivery date" />
 <input className={inputCls} type="number" min="0" placeholder="Price ৳" value={price} onChange={(e) => setPrice(e.target.value)} aria-label="Delivery price" />
 </div>
 <div className="mt-3">
 <label className="block text-xs text-vault-muted">
 Agreed delivery date
 <DateInput className={inputCls + " mt-1"} value={expectedDeliveryDate} onChange={setExpectedDeliveryDate} ariaLabel="Agreed delivery date" />
 </label>
 <label className="mt-3 block text-xs text-vault-muted"><input type="checkbox" checked={partial} onChange={e=>setPartial(e.target.checked)}/> Partial delivery · pause collection for review</label>
 </div>
 <input className={inputCls + " mt-3"} placeholder="Products delivered (e.g. 20 cartons soap)" value={products} onChange={(e) => setProducts(e.target.value)} />
 {/* Delivery evidence (v0.15.0, Batch 4, audit J-P1-11): a REQUIRED
     structured note — what, how many, in what condition — plus a
     type. A photo delivery additionally carries a PNG photo. */}
 <p className="mt-3 text-xs font-semibold text-vault-muted">Delivery evidence — required</p>
 <div className="mt-2 flex gap-2" role="group" aria-label="Evidence type">
 <button type="button" onClick={() => setEvidenceType("note")} aria-pressed={evidenceType === "note"} className={`${ghostBtn} flex-1 ${evidenceType === "note" ? "border-vault-gold text-vault-ink" : ""}`}>Note</button>
 <button type="button" onClick={() => setEvidenceType("photo")} aria-pressed={evidenceType === "photo"} className={`${ghostBtn} flex-1 ${evidenceType === "photo" ? "border-vault-gold text-vault-ink" : ""}`}>Photo</button>
 </div>
 <input className={inputCls + " mt-2"} placeholder="What was delivered (e.g. 20 cartons soap)" value={evidenceWhat} onChange={(e) => setEvidenceWhat(e.target.value)} aria-label="What was delivered" />
 <div className="mt-2 grid grid-cols-2 gap-2">
 <input className={inputCls} placeholder="How many (e.g. 20 cartons)" value={evidenceQty} onChange={(e) => setEvidenceQty(e.target.value)} aria-label="How many delivered" />
 <input className={inputCls} placeholder="Condition (e.g. Good, 2 damaged)" value={evidenceCondition} onChange={(e) => setEvidenceCondition(e.target.value)} aria-label="Condition of the goods" />
 </div>
 {evidenceType === "photo" && (
 <label className="mt-2 block text-xs text-vault-muted">
 PNG photo of the delivery (up to 5 MB)
 <input className={inputCls + " mt-1"} type="file" accept="image/png" onChange={(e) => setEvidencePhoto(e.target.files?.[0] ?? null)} aria-label="Photo of the delivery" />
 </label>
 )}
 <button onClick={recordDelivery} disabled={!deliveryDate || !products || !evidenceWhat.trim() || !evidenceQty.trim() || !evidenceCondition.trim() || (evidenceType === "photo" && !evidencePhoto)} className={`${ghostBtn} mt-3 w-full`}>
 Record delivery
 </button>
 {(!deliveryDate || !products || !evidenceWhat.trim() || !evidenceQty.trim() || !evidenceCondition.trim() || (evidenceType === "photo" && !evidencePhoto)) && (
 <p className="mt-2 text-xs leading-relaxed text-vault-muted">
 Enter the delivery date and the products first — plus the evidence: what was delivered, how many, and in what condition{evidenceType === "photo" ? ", and the PNG photo" : ""}. The button stays grey until all of them are there.
 </p>
 )}
 {deliveryMsg && <p className="mt-3 text-sm leading-relaxed text-vault-ink/75">{deliveryMsg}</p>}
 </>
 )}
 </div>

 <div className={blockCls}>
 <span className={blockTitle}>Close out</span>
 {lockedPromises.length === 0 ? (
 <p className="mt-3 text-sm text-vault-muted">No locked promises to close.</p>
 ) : (
 <>
 <div className="mt-3 grid grid-cols-2 gap-2">
 <button onClick={() => closeOut("KEPT")} disabled={closeTooEarly} className={goldBtn}>
 Kept — issue receipt
 </button>
 <button
 onClick={() => closeOut("BROKEN")}
 disabled={closeTooEarly}
 className="rounded-lg border border-hairline px-5 py-2.5 text-sm font-semibold text-vault-ink/80 transition-colors hover:border-red-300 hover:text-[#b3261e] disabled:cursor-not-allowed disabled:bg-black/[0.06] disabled:text-vault-muted/60 disabled:hover:border-hairline disabled:hover:text-vault-muted/60"
 >
 Broken
 </button>
 </div>
 {closeTooEarly && (
 <p className="mt-2 text-xs leading-relaxed text-vault-muted">
 Not due yet — this commitment is for {formatDateBD(closeDueDate)} and money is still owed, so it cannot be marked kept or broken today. These buttons open on the promised date, or sooner if the bill is paid in full.
 </p>
 )}
 {closeMsg && <p className="mt-3 text-sm leading-relaxed text-vault-ink/75">{closeMsg}</p>}
 </>
 )}
 </div>
 </div>
 </div>
 );
}
