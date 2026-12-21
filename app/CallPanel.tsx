"use client";
import { useEffect, useRef, useState } from "react";
// v0.16.0, P2 batch, audit J-P2-02: the input + button atoms
// live in the shared module now — this file used to carry its
// own copies.
import { inputCls, goldBtn } from "@/lib/ui";
import { formatTaka } from "@/lib/format";
import ConsentUnblockHint, { type ConsentBlockedState } from "./ConsentUnblock";


export interface CallShop {
 shopId: number;
 shopName: string;
 invoiceId: number;
 number: string;
 amount: number;
 /** What is still owed (v0.12.0, §16 item 6): invoice amount minus
  *  matched payments. Call UIs negotiate from this, never `amount`. */
 remaining: number;
 disputed: boolean;
 disputeReason: string | null;
 permission: boolean;
 /** How the permission to call was granted, in plain words (v0.15.1,
  *  Batch 4, audit J-P1-07 — honest labelling): staff-attested or
  *  verified retailer consent. Shown where the call is placed. */
 consentLabel: string;
 /** Why calls are blocked for consent, or null when consent (or a
  *  demo grant) is in place — drives the unblock hint. */
 consentBlockedState?: ConsentBlockedState | null;
 consentWithdrawnAt?: string | null;
 /** Invoice due date (yyyy-mm-dd), shown in the picker so several
  *  open bills from one shop can be told apart. */
 dueDate?: string;
 phone: string | null;
}

/** The pre-filled WhatsApp text for the dispute card's "Talk to them"
 * button. Person-to-person about the dispute only — it names the shop
 * and the invoice and never asks for payment (no "pay"/"payment"/
 * "owe" wording anywhere). The message contract is pinned by a test in
 * tests/retailer-link.test.ts, which mirrors this exact text. */
export function disputeWhatsAppText(shopName: string, invoiceNumber: string): string {
 return `Hello ${shopName} — this is DueMate, about the dispute on invoice ${invoiceNumber}. Can we talk it through?`;
}


 export default function CallPanel({ shops }: { shops: CallShop[] }) {
 // Default to the first shop that can actually be called (v0.11.11,
 // review item 12) — same as LiveCall: the disputed invoice used to
 // be the default, so the script opened on the one shop that cannot
 // be called.
 // Selection is by invoice, not shop: one shop can have several open
 // bills in the picker, each practisable on its own.
 const [invoiceId, setInvoiceId] = useState(
 () => shops.find((s) => !s.disputed && s.permission)?.invoiceId ?? shops[0]?.invoiceId ?? 0
 );
 const [step, setStep] = useState(-1);
 const timer = useRef<ReturnType<typeof setInterval> | null>(null);

 const shop = shops.find((s) => s.invoiceId === invoiceId);
 const blocked = !shop || shop.disputed || !shop.permission;

 const script: { who: "ai" | "shop"; bn: string; en: string }[] = shop
 ? [
 { who: "ai", bn: "আসসালামু আলাইকুম, আমি DueMate থেকে বলছি।", en: "Hello — this is DueMate, calling with permission." },
 { who: "ai", bn: `${shop.number} নম্বর চালানে ${formatTaka(shop.remaining)} বাকি আছে। হিসাবটা কি ঠিক আছে?`, en: `Invoice ${shop.number} shows ${formatTaka(shop.remaining)} outstanding. Is the balance right?` },
 { who: "shop", bn: "হ্যাঁ, হিসাবটা ঠিক আছে।", en: "Yes, the balance is right." },
 { who: "ai", bn: "ধন্যবাদ। কবে দিতে পারবেন?", en: "Thank you. When can you pay?" },
 { who: "shop", bn: "শুক্রবারের মধ্যে দিয়ে দেব।", en: "By Friday." },
 { who: "ai", bn: "ঠিক আছে, শুক্রবারই রাখলাম। ধন্যবাদ।", en: "Locked for Friday, then. Thank you." },
 ]
 : [];

 useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);

 function play() {
 if (blocked) return;
 setStep(0);
 if (timer.current) clearInterval(timer.current);
 timer.current = setInterval(() => {
 setStep((s) => {
 if (s >= script.length - 1) {
 if (timer.current) clearInterval(timer.current);
 return s;
 }
 return s + 1;
 });
 }, 1500);
 }


 return (
 <div className="rounded-2xl border border-hairline bg-vault-panel p-5 text-left sm:p-6">
 {/* TRAINING MATERIAL ONLY: fixed scripted preview. No live dispute
     controls here — practice must never mutate a real record; real
     disputes are worked from Agreements · Disputes. */}
 <p className="mb-4 inline-block rounded-full border border-amber-400/50 bg-amber-400/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#7a5500]">
  Training material only — scripted sample, not a real call
 </p>
 <label className="block text-xs font-semibold uppercase tracking-wider text-vault-muted">
 Shop for this call script
 <select
 className={inputCls + " mt-2"}
 value={invoiceId}
 onChange={(e) => { setInvoiceId(Number(e.target.value)); setStep(-1); }}
 >
 {shops.map((s) => (
 <option key={s.invoiceId} value={s.invoiceId} className="text-black">
 {s.shopName} — {s.number} — {formatTaka(s.remaining)} still owed{s.remaining < s.amount ? ` (of ${formatTaka(s.amount)})` : ""}{s.dueDate ? ` · due ${s.dueDate}` : ""}{s.disputed ? " · disputed" : ""}
 </option>
 ))}
 </select>
 </label>

 {/* v0.15.1, Batch 4, audit J-P1-07: the consent line sits under the
     shop picker and above the play button — staff read how the
     permission was granted before placing the call, not after. */}
 {shop && (
 <p className="mt-2 text-xs leading-relaxed text-vault-muted">
 Consent — {shop.consentLabel}
 </p>
 )}

 {shop?.disputed && (
 <div className="mt-4 rounded-2xl border border-red-400/40 bg-red-400/10 p-4 text-left">
 <p className="text-sm font-bold text-[#b3261e]">Dispute open — whole bill paused, no payment ask on any part of it until decided</p>
 <p className="mt-2 break-words text-sm leading-relaxed text-vault-ink/85">
 <b>{shop.shopName}</b> · {shop.number} · {formatTaka(shop.remaining)}
 </p>
 {shop.disputeReason && (
 <p className="mt-1 break-words text-sm leading-relaxed text-[#b3261e]">“{shop.disputeReason}”</p>
 )}
 <p className="mt-3 text-sm text-vault-muted">This is practice material — it cannot decide or contact anyone about this dispute. Work the real case in <a className="font-semibold text-vault-gold" href="/dashboard/disputes">Agreements · Disputes</a>.</p>
 </div>
 )}
 {shop && !shop.permission && !shop.disputed && (
 <div className="mt-4 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm leading-relaxed text-[#7a5500]">
 <p>No permission — calls blocked for this shop.</p>
 <ConsentUnblockHint state={shop.consentBlockedState} withdrawnAt={shop.consentWithdrawnAt} className="mt-1" />
 </div>
 )}

 <button onClick={play} disabled={blocked || (step >= 0 && step < script.length - 1)} className={`${goldBtn} mt-4 w-full`}>
 {step >= 0 && step < script.length - 1 ? "Calling…" : step >= script.length - 1 ? "Call again" : "▶ Play the call"}
 </button>
 {blocked && (
 <p className="mt-2 text-xs leading-relaxed text-vault-muted">
 {shop?.disputed
 ? "Disabled — a dispute is open and the whole bill is paused until decided. Pick another shop to hear the script."
 : !shop?.permission
 ? "Disabled — calls are paused for this shop. Pick another shop to hear the script."
 : "Pick a shop above to hear the script."}
 </p>
 )}

 {step >= 0 && (
 <div className="mt-4 space-y-3">
 {script.slice(0, step + 1).map((l, i) => (
 <div key={i} className={l.who === "ai" ? "pr-8" : "pl-8 text-right"}>
 <p
 className={`inline-block rounded-2xl px-4 py-2.5 text-[15px] leading-relaxed ${
 l.who === "ai" ? "bg-vault-gold/15 text-left" : "bg-black/[0.03] text-left"
 }`}
 >
 {l.bn}
 <span className="mt-0.5 block text-xs text-vault-muted">{l.en}</span>
 </p>
 </div>
 ))}
 {step >= script.length - 1 && (
 <p className="text-sm text-[#7a5500]">Sample ends here — no promise was locked and no call was made.</p>
 )}
 </div>
 )}

 <p className="mt-4 border-t border-dashed border-hairline pt-4 text-sm text-vault-muted">Practice only — nothing here opens or resolves a real dispute. Record a real dispute from the bill's follow-up page.</p>
 </div>
 );
}
