"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

export interface OpenInvoice {
 id: number;
 number: string;
 amount: number;
 /** Outstanding balance (v0.11.1): what is still owed after any
 * partial payments. */
 remaining: number;
 shopName: string;
}

/** A cash payment staff recorded but the owner has not confirmed yet
 * (v0.11.7): unmatched, counts for nothing until confirmed. */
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
 * paid on their own phone (v0.11.7): a note only, never a payment. */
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
 "w-full min-w-0 rounded-lg bg-vault-navy3 border border-[rgba(169,178,204,0.28)] px-3 py-2 text-sm text-vault-ink placeholder:text-vault-muted/60 focus:outline-none focus:border-vault-gold";
const blockCls =
 "rounded-2xl border border-[rgba(169,178,204,0.18)] bg-vault-panel p-5 text-left sm:p-6";
const blockTitle =
 "font-mono text-[11px] uppercase tracking-[0.25em] text-vault-muted";
const goldBtn =
 "rounded-lg bg-vault-gold px-5 py-2.5 text-sm font-bold text-[#231600] transition-colors hover:bg-vault-goldsoft disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40";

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
 return <p className="text-sm text-vault-muted">No open invoices right now.</p>;
 }

 return (
 <div className="grid gap-4 sm:gap-5 lg:grid-cols-2">
 <div className={blockCls}>
 <div className="flex items-center justify-between gap-2">
 <span className={blockTitle}>Stripe payment — simulated</span>
 <span className="rounded-full bg-vault-gold/15 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-vault-goldsoft">
 No real money
 </span>
 </div>
 <label className="mt-4 block text-xs font-semibold uppercase tracking-wider text-vault-muted">
 Invoice — Stripe (simulated)
 <select className={inputCls + " mt-2"} value={selId} onChange={(e) => setInvId(Number(e.target.value))}>
 {openInvoices.map((i) => (
 <option key={i.id} value={i.id} className="text-black">
 {i.number} — {i.shopName} — ৳{i.amount.toLocaleString("en-IN")}
 </option>
 ))}
 </select>
 </label>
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
 <p className="mt-3 text-sm leading-relaxed text-vault-ink/70">
 Record the cash you collected. The owner must confirm it before
 the invoice counts it as paid — recording alone settles nothing.
 </p>
 <label className="mt-4 block text-xs font-semibold uppercase tracking-wider text-vault-muted">
 Invoice — Cash
 <select
 className={inputCls + " mt-2"}
 value={cashSelId}
 onChange={(e) => { setCashInvId(Number(e.target.value)); setCashMsg(null); }}
 >
 {openInvoices.map((i) => (
 <option key={i.id} value={i.id} className="text-black">
 {i.number} — {i.shopName} — ৳{i.amount.toLocaleString("en-IN")}
 </option>
 ))}
 </select>
 </label>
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
 {!cashAmount && busy === "" && (
 <p className="mt-2 text-xs leading-relaxed text-vault-muted">
 Enter the amount above first — the button stays grey until there is one.
 </p>
 )}
 <p className="mt-3 text-xs text-vault-muted">Recorded under your signed-in staff account — no name to type.</p>
 {cashMsg && (
 <p className={`mt-3 text-sm leading-relaxed ${cashMsg.ok ? "text-emerald-300" : "text-red-300"}`}>{cashMsg.text}</p>
 )}
 </div>

 <div className={blockCls}>
 <span className={blockTitle}>Cash waiting for owner confirmation</span>
 {visiblePending.length === 0 ? (
 <p className="mt-4 text-sm text-vault-muted">No cash waiting for confirmation.</p>
 ) : (
 <div className="mt-4 space-y-3">
 {visiblePending.map((p) => (
 <div key={p.id} className="rounded-xl border border-[rgba(169,178,204,0.18)] bg-vault-navy3 px-4 py-3">
 <div className="flex items-start justify-between gap-3">
 <div>
 <b className="text-sm">{p.shopName} · {p.invoiceNumber}</b>
 <p className="mt-0.5 text-xs text-vault-muted">
 Recorded by {p.recordedBy || "staff"} · {p.createdAt.slice(0, 10)}
 </p>
 </div>
 <b className="font-vault text-lg font-black">৳{p.amount.toLocaleString("en-IN")}</b>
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
 <p className="mt-2 text-xs text-vault-goldsoft">Recorded — waiting for owner confirmation.</p>
 )}
 </div>
 ))}
 </div>
 )}
 {confirmMsg && <p className="mt-3 text-sm leading-relaxed text-vault-ink/75">{confirmMsg}</p>}
 </div>

 <div className={blockCls}>
 <span className={blockTitle}>bKash transaction number</span>
 <p className="mt-3 text-sm leading-relaxed text-vault-ink/70">
 The retailer pays on their own phone — tap Pay with bKash on
 their bills link. After they pay, write down the bKash
 transaction number they show you. This is a note only: it
 never marks anything paid. The owner checks it against the
 bKash statement.
 </p>
 <label className="mt-4 block text-xs font-semibold uppercase tracking-wider text-vault-muted">
 Invoice — bKash note
 <select
 className={inputCls + " mt-2"}
 value={trxSelId}
 onChange={(e) => { setTrxInvId(Number(e.target.value)); setTrxMsg(null); }}
 >
 {openInvoices.map((i) => (
 <option key={i.id} value={i.id} className="text-black">
 {i.number} — {i.shopName} — ৳{i.amount.toLocaleString("en-IN")}
 </option>
 ))}
 </select>
 </label>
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
 {!trxNumber.trim() && busy === "" && (
 <p className="mt-2 text-xs leading-relaxed text-vault-muted">
 Enter the bKash transaction number above first — the button stays grey until there is one.
 </p>
 )}
 {trxMsg && (
 <p className={`mt-3 text-sm leading-relaxed ${trxMsg.ok ? "text-emerald-300" : "text-red-300"}`}>{trxMsg.text}</p>
 )}
 {trxNotes.length > 0 && (
 <div className="mt-4 space-y-2 border-t border-dashed border-[rgba(169,178,204,0.18)] pt-3">
 <p className="text-xs uppercase tracking-wider text-vault-muted">Noted transaction numbers</p>
 {trxNotes.map((n) => (
 <p key={n.id} className="text-sm text-vault-ink/75">
 <span className="font-mono text-xs text-vault-muted">{n.trxNumber}</span>
 {" — "}{n.shopName} · {n.invoiceNumber} · noted by {n.recordedBy || "staff"} · {n.createdAt.slice(0, 10)}
 </p>
 ))}
 </div>
 )}
 </div>
 </div>
 );
}
