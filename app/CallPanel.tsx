"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { whatsappUrl } from "../lib/phones.ts";
// v0.16.0, P2 batch, audit J-P2-02: the input + button atoms
// live in the shared module now — this file used to carry its
// own copies.
import { inputCls, goldBtn, ghostBtn } from "@/lib/ui";
import { formatTaka } from "@/lib/format";
import { csrfHeaders } from "@/lib/csrf-client";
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
 const router = useRouter();
 // Default to the first shop that can actually be called (v0.11.11,
 // review item 12) — same as LiveCall: the disputed invoice used to
 // be the default, so the script opened on the one shop that cannot
 // be called.
 const [shopId, setShopId] = useState(
 () => shops.find((s) => !s.disputed && s.permission)?.shopId ?? shops[0]?.shopId ?? 0
 );
 const [step, setStep] = useState(-1);
 const [reason, setReason] = useState("");
 const [msg, setMsg] = useState<string | null>(null);
 // "What we agreed" note for the dispute card, and the confirmation
 // shown after a resolve lands (the card itself unmounts once the
 // invoice is OPEN again, so the confirmation lives outside it).
 const [note, setNote] = useState("");
 const [disputeOutcome, setDisputeOutcome] = useState("not_upheld");
 const [resolved, setResolved] = useState<{ note: string | null } | null>(null);
 const timer = useRef<ReturnType<typeof setInterval> | null>(null);

 const shop = shops.find((s) => s.shopId === shopId);
 const blocked = !shop || shop.disputed || !shop.permission;
 // WhatsApp works DURING a dispute: a human chat about the dispute,
 // never a payment ask — so it is not part of the `blocked` gate
 // above, and the payment-ask call buttons stay greyed out.
 const waHref =
 shop?.disputed
 ? whatsappUrl(shop.phone, disputeWhatsAppText(shop.shopName, shop.number))
 : null;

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
 setMsg(null);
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

 async function raiseDispute() {
 if (!shop || !reason.trim()) return;
 const res = await fetch("/api/disputes", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({ invoiceId: shop.invoiceId, reason: reason.trim() }),
 });
 const data = await res.json();
 setMsg(res.ok ? data.message : data.error);
 if (res.ok) { setReason(""); setStep(-1); }
 router.refresh();
 }

 async function resolveDispute() {
 if (!shop) return;
 const agreed = note.trim();
 const res = await fetch("/api/disputes/resolve", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({ invoiceId: shop.invoiceId, note: agreed, outcome: disputeOutcome, reason: agreed }),
 });
 const data = await res.json();
 setMsg(res.ok ? data.message : data.error);
 if (res.ok) {
 setResolved({ note: agreed || null });
 setNote("");
 setReason("");
 setStep(-1);
 }
 router.refresh();
 }

 return (
 <div className="rounded-2xl border border-hairline bg-vault-panel p-5 text-left sm:p-6">
 {/* v0.12.0, §16 item 13 — TRAINING MATERIAL ONLY: this panel is a
     fixed, scripted preview of the call wording. It is not a call,
     not the demo, and nothing it plays locks anything. The dispute
     card below it is the live dispute workflow, not part of the
     script — it stays because staff resolve real disputes here. */}
 <p className="mb-4 inline-block rounded-full border border-amber-400/50 bg-amber-400/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#7a5500]">
  Training material only — scripted sample, not a real call
 </p>
 <label className="block text-xs font-semibold uppercase tracking-wider text-vault-muted">
 Shop for this call script
 <select
 className={inputCls + " mt-2"}
 value={shopId}
 onChange={(e) => { setShopId(Number(e.target.value)); setStep(-1); setMsg(null); setNote(""); setResolved(null); }}
 >
 {shops.map((s) => (
 <option key={s.shopId} value={s.shopId} className="text-black">
 {s.shopName} — {s.number} — {formatTaka(s.amount)}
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
 <p className="text-sm font-bold text-[#b3261e]">Dispute open — no payment ask</p>
 <p className="mt-2 break-words text-sm leading-relaxed text-vault-ink/85">
 <b>{shop.shopName}</b> · {shop.number} · {formatTaka(shop.remaining)}
 </p>
 {shop.disputeReason && (
 <p className="mt-1 break-words text-sm leading-relaxed text-[#b3261e]">“{shop.disputeReason}”</p>
 )}
 {waHref ? (
 <a
 href={waHref}
 target="_blank"
 rel="noreferrer"
 className={`${ghostBtn} mt-3 block w-full text-center`}
 >
 💬 Talk to them on WhatsApp
 </a>
 ) : (
 <>
 <button disabled className={`${ghostBtn} mt-3 w-full`}>
 💬 Talk to them on WhatsApp
 </button>
 <p className="mt-2 text-xs leading-relaxed text-vault-muted">
 Contact unavailable. Check permission before outreach.
 </p>
 </>
 )}
 <p className="mt-1.5 text-xs leading-relaxed text-vault-muted">
 A person-to-person chat about the dispute — never a payment ask.
 </p>
 <label className="mt-4 block text-xs font-semibold uppercase tracking-wider text-vault-muted">
 Decision
 </label>
 <select className={`${inputCls} mt-2`} value={disputeOutcome} onChange={(e) => setDisputeOutcome(e.target.value)}>
 <option value="upheld" className="text-black">Retailer is right — correct the balance</option>
 <option value="partly_upheld" className="text-black">Partly right — correct part of it</option>
 <option value="not_upheld" className="text-black">Balance stands — explain why</option>
 </select>
 <label className="mt-4 block text-xs font-semibold uppercase tracking-wider text-vault-muted">
 What we agreed (reason, at least 8 characters)
 </label>
 <input
 className={`${inputCls} mt-2`}
 placeholder="e.g. 2 cartons damaged — deduct ৳400"
 value={note}
 onChange={(e) => setNote(e.target.value)}
 />
 <button onClick={resolveDispute} disabled={note.trim().length < 8} className={`${goldBtn} mt-3 w-full`}>
 Resolve &amp; reopen
 </button>
 </div>
 )}
 {resolved && !shop?.disputed && (
 <p className="mt-4 rounded-xl border border-emerald-400/40 bg-emerald-400/10 px-4 py-3 text-sm leading-relaxed text-accent">
 ✓ Decision recorded. Check the ledger for the current balance.
 {resolved.note ? (
 <span className="block mt-1 text-vault-ink/80">Agreed: “{resolved.note}”</span>
 ) : null}
 </p>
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
 ? "Disabled — a dispute is open on this invoice. Pick another shop to hear the script."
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

 <div className="mt-4 border-t border-dashed border-hairline pt-4">
 {!shop?.disputed && (
 <div>
 <div className="flex gap-2">
 <input className={inputCls} placeholder="Dispute reason (e.g. 2 cartons damaged)" value={reason} onChange={(e) => setReason(e.target.value)} />
 <button onClick={raiseDispute} disabled={!reason.trim()} className={`${ghostBtn} shrink-0 whitespace-nowrap`}>
 Raise dispute
 </button>
 </div>
 {!reason.trim() && (
 <p className="mt-2 text-xs leading-relaxed text-vault-muted">
 Type the reason first — the button stays grey until there is one.
 </p>
 )}
 </div>
 )}
 {msg && <p className="mt-3 text-sm text-vault-ink/70">{msg}</p>}
 </div>
 </div>
 );
}
