"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { whatsappUrl } from "../lib/phones.ts";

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

const inputCls =
 "w-full min-w-0 rounded-lg bg-vault-navy3 border border-[rgba(169,178,204,0.28)] px-3 py-2 text-sm text-vault-ink placeholder:text-vault-muted/60 focus:outline-none focus:border-vault-gold";
const goldBtn =
 "rounded-lg bg-vault-gold px-5 py-2.5 text-sm font-bold text-[#231600] transition-colors hover:bg-vault-goldsoft disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40";
const ghostBtn =
 "rounded-lg border border-[rgba(169,178,204,0.28)] px-4 py-2 text-sm font-semibold text-vault-ink/80 transition-colors hover:border-vault-gold hover:text-vault-ink disabled:cursor-not-allowed disabled:border-white/10 disabled:text-white/40";
const fmt = (n: number) => "৳" + n.toLocaleString("en-IN");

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
 { who: "ai", bn: `${shop.number} নম্বর চালানে ${fmt(shop.remaining)} বাকি আছে। হিসাবটা কি ঠিক আছে?`, en: `Invoice ${shop.number} shows ${fmt(shop.remaining)} outstanding. Is the balance right?` },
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
 headers: { "Content-Type": "application/json" },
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
 headers: { "Content-Type": "application/json" },
 body: JSON.stringify({ invoiceId: shop.invoiceId, note: agreed }),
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
 <div className="rounded-2xl border border-[rgba(169,178,204,0.18)] bg-vault-panel p-5 text-left sm:p-6">
 {/* v0.12.0, §16 item 13 — TRAINING MATERIAL ONLY: this panel is a
     fixed, scripted preview of the call wording. It is not a call,
     not the demo, and nothing it plays locks anything. The dispute
     card below it is the live dispute workflow, not part of the
     script — it stays because staff resolve real disputes here. */}
 <p className="mb-4 inline-block rounded-full border border-amber-400/50 bg-amber-400/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-amber-200">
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
 {s.shopName} — {s.number} — {fmt(s.amount)}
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
 <p className="text-sm font-bold text-red-200">Dispute open — no payment ask</p>
 <p className="mt-2 break-words text-sm leading-relaxed text-vault-ink/85">
 <b>{shop.shopName}</b> · {shop.number} · {fmt(shop.remaining)}
 </p>
 {shop.disputeReason && (
 <p className="mt-1 break-words text-sm leading-relaxed text-red-200">“{shop.disputeReason}”</p>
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
 No usable phone saved for this shop — ask for their WhatsApp number.
 </p>
 </>
 )}
 <p className="mt-1.5 text-xs leading-relaxed text-vault-muted">
 A person-to-person chat about the dispute — never a payment ask.
 </p>
 <label className="mt-4 block text-xs font-semibold uppercase tracking-wider text-vault-muted">
 What we agreed
 </label>
 <input
 className={`${inputCls} mt-2`}
 placeholder="e.g. 2 cartons damaged — deduct ৳400"
 value={note}
 onChange={(e) => setNote(e.target.value)}
 />
 <button onClick={resolveDispute} className={`${goldBtn} mt-3 w-full`}>
 Resolve &amp; reopen
 </button>
 </div>
 )}
 {resolved && !shop?.disputed && (
 <p className="mt-4 rounded-xl border border-emerald-400/40 bg-emerald-400/10 px-4 py-3 text-sm leading-relaxed text-emerald-200">
 ✓ Resolved by a person — invoice open again
 {resolved.note ? (
 <span className="block mt-1 text-vault-ink/80">Agreed: “{resolved.note}”</span>
 ) : null}
 </p>
 )}
 {shop && !shop.permission && !shop.disputed && (
 <p className="mt-4 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm leading-relaxed text-amber-200">
 No permission — calls blocked for this shop.
 </p>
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
 l.who === "ai" ? "bg-vault-gold/15 text-left" : "bg-white/8 text-left"
 }`}
 >
 {l.bn}
 <span className="mt-0.5 block text-xs text-vault-muted">{l.en}</span>
 </p>
 </div>
 ))}
 {step >= script.length - 1 && (
 <p className="text-sm text-amber-200">Sample ends here — no promise was locked and no call was made.</p>
 )}
 </div>
 )}

 <div className="mt-4 border-t border-dashed border-[rgba(169,178,204,0.18)] pt-4">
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
