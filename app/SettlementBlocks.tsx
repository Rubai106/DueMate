"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatDateBD } from "@/lib/dates";
// v0.16.0, P2 batch, audit J-P2-02: the input + button atoms
// live in the shared module now — this file used to carry its
// own copies.
import { inputCls, goldBtn } from "@/lib/ui";
import { formatTaka, parseTakaInput } from "@/lib/format";
import { csrfHeaders } from "@/lib/csrf-client";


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
 * (v0.11.7): unmatched, counts for nothing until confirmed. The
 * invoice is NULL for cash received offline with no invoice to attach
 * it to (v0.11.13) — it shows as unreferenced cash until confirmed. */
export interface PendingCashItem {
 id: number;
 invoiceId: number | null;
 invoiceNumber: string | null;
 shopName: string;
 amount: number;
 recordedBy: string;
 createdAt: string;
 invoiceRemaining?: number | null;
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

const blockCls =
 "rounded-2xl border border-hairline bg-surface p-5 text-left sm:p-6";
const blockTitle =
 "font-mono text-[11px] uppercase tracking-[0.25em] text-vault-muted";

export default function SettlementBlocks({
 openInvoices,
 isAdmin = false,
 currentUsername = "",
 pendingCash = [],
 trxNotes = [],
 shops = [],
 bkashSandbox = true,
 initialInvoiceId = 0,
 initialShopId = 0,
}: {
 openInvoices: OpenInvoice[];
 isAdmin?: boolean;
 currentUsername?: string;
 pendingCash?: PendingCashItem[];
 trxNotes?: TrxNoteItem[];
 shops?: { id: number; name: string }[];
 /** bKash sandbox vs live, from the server (v0.11.16): sandbox is the
  *  default — the bKash block must say so plainly. */
 bkashSandbox?: boolean;
 initialInvoiceId?: number;
 initialShopId?: number;
}) {
 const router = useRouter();
 // router.refresh() is async: without a transition the busy flag
 // cleared while the old props were still on screen, so a confirmed
 // card stayed clickable and the Money lists read stale. Buttons
 // stay disabled until the refreshed props land, and a confirmed /
 // rejected card leaves the list at once (optimistic, server already
 // answered ok).
 const [refreshing, startRefresh] = useTransition();
 const refresh = () => startRefresh(() => router.refresh());
 const [resolvedCash, setResolvedCash] = useState<ReadonlySet<number>>(new Set());
 // Stale "waiting" text (v0.25.6, D8): a record message says the cash
 // is waiting for the owner; once that cash is confirmed/rejected the
 // message is cleared, and recording new cash clears the old confirm
 // message — the page never says "waiting" about money already decided.
 const [busy, setBusy] = useState("");
 const [offlineShopId, setOfflineShopId] = useState(shops.some((s) => s.id === initialShopId) ? initialShopId : (shops[0]?.id ?? 0));
 const [offlineAmount, setOfflineAmount] = useState("");
 const [offlineMsg, setOfflineMsg] = useState<{ ok: boolean; text: string } | null>(null);
 const [cashInvId, setCashInvId] = useState(openInvoices.some((i) => i.id === initialInvoiceId) ? initialInvoiceId : (openInvoices[0]?.id ?? 0));
 const [cashAmount, setCashAmount] = useState("");
 const [cashMsg, setCashMsg] = useState<{ ok: boolean; text: string } | null>(null);
 const [confirmMsg, setConfirmMsg] = useState<string | null>(null);
 const [rejectReasons, setRejectReasons] = useState<Record<number, string>>({});
 const [trxInvId, setTrxInvId] = useState(openInvoices.some((i) => i.id === initialInvoiceId) ? initialInvoiceId : (openInvoices[0]?.id ?? 0));
 const [trxNumber, setTrxNumber] = useState("");
 const [trxMsg, setTrxMsg] = useState<{ ok: boolean; text: string } | null>(null);

 // Selections must survive router.refresh(): if the chosen invoice was just
 // settled, fall back to the first open one instead of pointing at nothing.
 const cashSelId = openInvoices.some((i) => i.id === cashInvId) ? cashInvId : (openInvoices[0]?.id ?? 0);
 const trxSelId = openInvoices.some((i) => i.id === trxInvId) ? trxInvId : (openInvoices[0]?.id ?? 0);
 const offlineSelId = shops.some((s) => s.id === offlineShopId) ? offlineShopId : (shops[0]?.id ?? 0);
 const hasInvoices = openInvoices.length > 0;
 // Cash for a bill can never exceed what it still owes — disable the
 // record button (figure named below) instead of bouncing off submit.
 const cashSel = openInvoices.find((i) => i.id === cashSelId);
 const cashOverBalance = !!cashSel && cashAmount !== "" && parseTakaInput(cashAmount) > cashSel.remaining;

 // Pending cash the viewer may see: the owner sees every staff
 // member's recorded cash; staff see only the cash they recorded
 // themselves — and never a Confirm button.
 const visiblePending = (isAdmin
 ? pendingCash
 : pendingCash.filter((p) => p.recordedBy === currentUsername)
 ).filter((p) => !resolvedCash.has(p.id));

 // A saved key belongs to this tab, operator, command type and exact declaration.
 function commandSlot(kind:string){return "duemate.cash."+currentUsername+"."+kind;}
 function declarationKey(kind:string,id:number,amount:number){
   const slot=commandSlot(kind);
   const intent=JSON.stringify([id,amount]);
   const saved=sessionStorage.getItem(slot);
   if(saved){const previous=JSON.parse(saved);if(previous.intent===intent)return String(previous.key);}
   const key=crypto.randomUUID();sessionStorage.setItem(slot,JSON.stringify({intent,key}));return key;
 }
 async function cashRecord() {
 if (!cashSelId) return;
 const sel = openInvoices.find((i) => i.id === cashSelId);
 const amt = parseTakaInput(cashAmount);
 if (!Number.isInteger(amt) || amt <= 0) { setCashMsg({ ok: false, text: "Enter the cash amount in whole taka." }); return; }
 if (sel && amt > sel.remaining) { setCashMsg({ ok: false, text: `That is more than the ${formatTaka(sel.remaining)} still owed on ${sel.number}. Record only what is owed here, or record the extra as cash received offline.` }); return; }
 setBusy("cash");
 setCashMsg(null);
 try {
 const res = await fetch("/api/payments/cash", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({ invoiceId: cashSelId, amount: parseTakaInput(cashAmount), idempotencyKey:declarationKey("invoice",cashSelId,parseTakaInput(cashAmount)) }),
 });
 const data = await res.json();
 setCashMsg(res.ok ? { ok: true, text: `${sel?.shopName ?? ""} · ${sel?.number ?? ""} — ${data.message}` } : { ok: false, text: data.error ?? "Failed" });
 if (res.ok) {sessionStorage.removeItem(commandSlot("invoice"));setCashAmount("");setConfirmMsg(null);}
 refresh();
 } catch {
 setCashMsg({ ok: false, text: "Couldn't reach the server — check the connection and try again" });
 } finally {
 setBusy("");
 }
 }

 async function cashConfirm(item: PendingCashItem) {
 const paymentId = item.id;
 setBusy(`confirm-${paymentId}`);
 setConfirmMsg(null);
 try {
 const res = await fetch("/api/payments/cash/confirm", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({ paymentId }),
 });
 const data = await res.json();
 if (res.ok) { setResolvedCash((prev) => new Set(prev).add(paymentId)); setCashMsg(null); setOfflineMsg(null); }
 setConfirmMsg(res.ok ? `✓ ${item.shopName} · ${item.invoiceNumber ?? "Unreferenced cash"} — ${data.message}` : `✕ ${data.error ?? "Failed"}`);
 refresh();
 } catch {
 setConfirmMsg("✕ Couldn't reach the server — check the connection and try again");
 } finally {
 setBusy("");
 }
 }

 async function cashReject(item: PendingCashItem) {
 const paymentId = item.id;
 const reason = (rejectReasons[paymentId] ?? "").trim();
 if (reason.length < 4) { setConfirmMsg("✕ Write why this pending cash is being rejected (at least 4 characters) in the box above the Reject button."); return; }
 setBusy(`reject-${paymentId}`);
 setConfirmMsg(null);
 try {
 const res = await fetch("/api/payments/cash/reject", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({ paymentId, reason }),
 });
 const data = await res.json();
 if (res.ok) { setResolvedCash((prev) => new Set(prev).add(paymentId)); setCashMsg(null); setOfflineMsg(null); }
 setConfirmMsg(res.ok ? `✓ ${item.shopName} · ${item.invoiceNumber ?? "Unreferenced cash"} — ${data.message}` : `✕ ${data.error ?? "Failed"}`);
 refresh();
 } catch {
 setConfirmMsg("✕ Couldn't reach the server — check the connection and try again");
 } finally {
 setBusy("");
 }
 }

 // Cash received offline with no invoice to attach it to (v0.11.13):
 // same rule as the invoice Cash block — recorded unmatched, the
 // owner must confirm it before it counts.
 async function offlineRecord() {
 if (!offlineSelId) return;
 setBusy("offline");
 setOfflineMsg(null);
 try {
 const res = await fetch("/api/payments/cash/unreferenced", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({ shopId: offlineSelId, amount: parseTakaInput(offlineAmount), idempotencyKey:declarationKey("offline",offlineSelId,parseTakaInput(offlineAmount)) }),
 });
 const data = await res.json();
 setOfflineMsg(res.ok ? { ok: true, text: `${shops.find((x) => x.id === offlineSelId)?.name ?? "Shop"} — ${data.message}` } : { ok: false, text: data.error ?? "Failed" });
 if (res.ok) {sessionStorage.removeItem(commandSlot("offline"));setOfflineAmount("");setConfirmMsg(null);}
 refresh();
 } catch {
 setOfflineMsg({ ok: false, text: "Couldn't reach the server — check the connection and try again" });
 } finally {
 setBusy("");
 }
 }

 async function trxNoteSave() {
 if (!trxSelId || !trxNumber.trim()) return;
 setBusy("trx");
 setTrxMsg(null);
 try {
 const res = await fetch("/api/payments/bkash/trx-note", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({ invoiceId: trxSelId, trxNumber: trxNumber.trim() }),
 });
 const data = await res.json();
 const trxSel = openInvoices.find((i) => i.id === trxSelId);
 setTrxMsg(res.ok ? { ok: true, text: `${trxSel?.shopName ?? ""} · ${trxSel?.number ?? ""} — ${data.message}` } : { ok: false, text: data.error ?? "Failed" });
 if (res.ok) setTrxNumber("");
 refresh();
 } catch {
 setTrxMsg({ ok: false, text: "Couldn't reach the server — check the connection and try again" });
 } finally {
 setBusy("");
 }
 }

 // Offline cash needs no open invoice — a prepayment, or money for
 // work not yet invoiced — so the panel stays up as long as there is
 // a shop to record it against or cash waiting for confirmation.
 if (!hasInvoices && visiblePending.length === 0 && shops.length === 0) {
 return <p className="text-sm text-vault-muted">No open invoices right now.</p>;
 }

 return (
 <div className="grid items-start gap-4 sm:gap-5 lg:grid-cols-2">
 <div id="verify" className={blockCls + " scroll-mt-4"}>
 <span className={blockTitle}>Cash waiting for owner confirmation ({visiblePending.length})</span>
 {visiblePending.length === 0 ? (
 <p className="mt-4 text-sm text-vault-muted">No cash waiting for confirmation.</p>
 ) : (
 <div className="mt-4 space-y-3">
 {visiblePending.map((p) => (
 <div key={p.id} className="rounded-xl border border-hairline bg-paper px-4 py-3">
 <div className="flex items-start justify-between gap-3">
 <div>
 <b className="text-sm">{p.shopName} · {p.invoiceNumber ?? "Unreferenced cash"}</b>
 <p className="mt-0.5 text-xs text-vault-muted">
 Recorded — waiting for owner confirmation · Recorded by {p.recordedBy || "staff"} · {formatDateBD(p.createdAt.slice(0, 10))}
 </p>
 {p.invoiceId !== null && p.invoiceRemaining != null && p.amount > p.invoiceRemaining && (
 <p className="mt-1 rounded-md bg-[#fdf1ef] px-2 py-1 text-xs font-semibold text-[#8e2318]">
 Larger than what the bill still owes ({formatTaka(p.invoiceRemaining)}) — it cannot be confirmed as recorded. Reject it with a reason, then record the right amount (and any extra as cash with no bill).
 </p>
 )}
 </div>
 <b className="font-vault text-lg font-black">{formatTaka(p.amount)}</b>
 </div>
 {isAdmin ? (
 <>
 <button
 onClick={() => cashConfirm(p)}
 disabled={busy !== "" || refreshing || (p.invoiceId !== null && p.invoiceRemaining != null && p.amount > p.invoiceRemaining)}
 className={`${goldBtn} mt-3 w-full`}
 >
 {busy === `confirm-${p.id}` ? "Confirming…" : p.invoiceId === null ? "Confirm cash received" : p.invoiceRemaining != null && p.amount > p.invoiceRemaining ? "Cannot confirm — larger than the bill" : "Confirm — count it as paid"}
 </button>
 <label className="mt-3 block text-xs font-semibold uppercase tracking-wider text-vault-muted">
 Why reject this pending cash? (recorded; it can never be confirmed afterwards)
 <input
 className={inputCls + " mt-1"}
 placeholder="e.g. wrong amount recorded"
 value={rejectReasons[p.id] ?? ""}
 onChange={(e) => setRejectReasons({ ...rejectReasons, [p.id]: e.target.value })}
 />
 </label>
 <button
 onClick={() => cashReject(p)}
 disabled={busy !== "" || refreshing}
 className="mt-2 w-full rounded-lg border border-[#b3261e]/40 px-4 py-2 text-sm font-semibold text-[#b3261e]"
 >
 {busy === `reject-${p.id}` ? "Rejecting…" : "Reject this pending cash"}
 </button>
 </>
 ) : (
 <p className="mt-2 text-xs text-vault-goldsoft">Recorded — waiting for owner confirmation.</p>
 )}
 </div>
 ))}
 </div>
 )}
 {confirmMsg && <p className="mt-3 text-sm leading-relaxed text-vault-ink/75">{confirmMsg}</p>}
 </div>

 {hasInvoices && (
 <div id="record" className={blockCls + " scroll-mt-4"}>
 <span className={blockTitle}>Record cash for a bill</span>
 <p className="mt-3 text-sm leading-relaxed text-vault-ink/70">
 Record the cash you collected. The owner must confirm it before
 the invoice counts it as paid — recording alone settles nothing.
 </p>
 <label className="mt-4 block text-xs font-semibold uppercase tracking-wider text-vault-muted">
 Invoice — Cash
 <select
 className={inputCls + " mt-2"}
 value={cashSelId}
 onChange={(e) => { sessionStorage.removeItem(commandSlot("invoice"));setCashInvId(Number(e.target.value)); setCashMsg(null); }}
 >
 {openInvoices.map((i) => (
 <option key={i.id} value={i.id} className="text-black">
 {i.number} — {i.shopName} — {formatTaka(i.remaining)} still owed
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
 aria-label="Cash amount in taka"
 value={cashAmount}
 onChange={(e) => {if(cashAmount!=="")sessionStorage.removeItem(commandSlot("invoice"));setCashAmount(e.target.value)}}
 />
 </div>
 <button
 onClick={cashRecord}
 disabled={busy !== "" || refreshing || !cashAmount || cashOverBalance}
 className={`${goldBtn} mt-3 w-full`}
 >
 {busy === "cash" ? "Recording…" : "Record cash collected"}
 </button>
 {!cashAmount && busy === "" && (
 <p className="mt-2 text-xs leading-relaxed text-vault-muted">
 Enter the amount above first — the button stays grey until there is one.
 </p>
 )}
 {cashOverBalance && cashSel && (
 <p role="alert" className="mt-2 text-xs font-semibold leading-relaxed text-[#b3261e]">
 That is more than the {formatTaka(cashSel.remaining)} still owed on {cashSel.number}. Record {formatTaka(cashSel.remaining)} or less here, or record the extra as cash received offline below.
 </p>
 )}
 <p className="mt-3 text-xs text-vault-muted">Recorded under your signed-in staff account — no name to type.</p>
 {cashMsg && (
 <p role="status" className={`mt-3 text-sm leading-relaxed ${cashMsg.ok ? "text-accent" : "text-[#b3261e]"}`}>{cashMsg.text}</p>
 )}
 </div>
 )}

 {/* v0.11.13: cash received offline with no invoice to attach it
     to. Same rule as the invoice Cash block — the owner must confirm
     it before it counts, and it stays listed as unreferenced cash
     until then. */}
 <div className={blockCls}>
 <span className={blockTitle}>Cash with no bill yet</span>
 <p className="mt-3 text-sm leading-relaxed text-vault-ink/70">
 Someone handed over cash with no invoice to attach it to. Record
 the amount and shop. An owner must confirm the cash and assign
 it to an invoice before that balance changes.
 </p>
 <label className="mt-4 block text-xs font-semibold uppercase tracking-wider text-vault-muted">
 Shop — cash received offline
 <select
 className={inputCls + " mt-2"}
 value={offlineSelId}
 onChange={(e) => { sessionStorage.removeItem(commandSlot("offline"));setOfflineShopId(Number(e.target.value)); setOfflineMsg(null); }}
 >
 {shops.map((s) => (
 <option key={s.id} value={s.id} className="text-black">
 {s.name}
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
 value={offlineAmount}
 onChange={(e) => {if(offlineAmount!=="")sessionStorage.removeItem(commandSlot("offline"));setOfflineAmount(e.target.value)}}
 />
 </div>
 <button
 onClick={offlineRecord}
 disabled={busy !== "" || refreshing || !offlineAmount || !offlineSelId}
 className={`${goldBtn} mt-3 w-full`}
 >
 {busy === "offline" ? "Recording…" : "Record cash received offline"}
 </button>
 {!offlineAmount && busy === "" && offlineSelId !== 0 && (
 <p className="mt-2 text-xs leading-relaxed text-vault-muted">
 Enter the amount above first — the button stays grey until there is one.
 </p>
 )}
 {offlineSelId === 0 && (
 <p className="mt-2 text-xs leading-relaxed text-vault-muted">
 No shops yet — add a shop first.
 </p>
 )}
 {offlineMsg && (
 <p className={`mt-3 text-sm leading-relaxed ${offlineMsg.ok ? "text-accent" : "text-[#b3261e]"}`}>{offlineMsg.text}</p>
 )}
 </div>

 {hasInvoices && (
 <div className={blockCls}>
 <span className={blockTitle}>bKash transaction number</span>
 <p className="mt-3 text-sm leading-relaxed text-vault-ink/70">
 The retailer pays on their own phone — tap Pay with bKash on
 their bills link. After they pay, write down the bKash
 transaction number they show you. This is a note only: it
 never marks anything paid. The owner checks it against the
 bKash statement.
 </p>
 {/* bKash sandbox vs live, unmistakable (v0.11.16). */}
 <p className="mt-2 text-xs font-semibold leading-relaxed text-[#7a5500]">
 {bkashSandbox
 ? "bKash: Sandbox — test payments only, no real money moves."
 : "bKash: Live — real payments."}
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
 {i.number} — {i.shopName} — {formatTaka(i.remaining)} still owed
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
 disabled={busy !== "" || refreshing || !trxNumber.trim()}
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
 <p className={`mt-3 text-sm leading-relaxed ${trxMsg.ok ? "text-accent" : "text-[#b3261e]"}`}>{trxMsg.text}</p>
 )}
 {trxNotes.length > 0 && (
 <div className="mt-4 space-y-2 border-t border-dashed border-hairline pt-3">
 <p className="text-xs uppercase tracking-wider text-vault-muted">Noted transaction numbers</p>
 {trxNotes.map((n) => (
 <p key={n.id} className="text-sm text-vault-ink/75">
 <span className="font-mono text-xs text-vault-muted">{n.trxNumber}</span>
 {" — "}{n.shopName} · {n.invoiceNumber} · noted by {n.recordedBy || "staff"} · {formatDateBD(n.createdAt.slice(0, 10))}
 </p>
 ))}
 </div>
 )}
 </div>
 )}
 </div>
 );
}
