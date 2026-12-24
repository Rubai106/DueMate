"use client";
import { useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { formatDateBD, dhakaDateOf } from "@/lib/dates";
// v0.16.0, P2 batch, audit J-P2-02: the input + button atoms
// live in the shared module now — this file used to carry its
// own copies.
import { inputCls, goldBtn, ghostBtn } from "@/lib/ui";
import { formatTaka, parseTakaInput, takaDigits } from "@/lib/format";
import { csrfHeaders } from "@/lib/csrf-client";
import { Avatar, Chip } from "./dashboard/kit";
import BillBar from "./BillBar";
import { BothSides } from "./BothSides";
import { isLive } from "@/lib/ai-call/labels";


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
 dispute?: { reason: string; amount: number | null; byRetailer: boolean } | null;
 /** The last AI call that asked the shop about this entry. */
 check?: { status: string; outcome: string | null; said: number | null; at: string; disputed: boolean } | null;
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

// v0.27.0: the shared card surface and a real section title (sentence
// case, ink) instead of a tiny grey mono label.
const blockCls =
 "min-w-0 rounded-2xl border border-hairline bg-surface text-left";
const blockTitle =
 "text-[0.95rem] font-semibold text-vault-ink";

const LAST_CHECK: Record<string, string> = { dispute: "On a call, the shop said something is wrong.", unclear: "The last call brought no clear answer.", hung_up: "They hung up before a clear answer.", callback_requested: "They asked for a call at another time.",
 no_response: "Someone answered but nobody spoke.", wrong_person: "The wrong person answered.", no_answer: "Nobody answered the last call.", busy: "The line was busy.", declined: "The last call was rejected.", unreachable: "The last call did not reach the phone.", failed: "The last call broke off." };
const askHref = (p: PendingCashItem) => `/dashboard/follow-up/${p.invoiceId}?cash=${p.id}#ai-call`;
const PENDING_FIRST = 8;
const PICK_LIMIT = 50;
type Task = "bill" | "nobill" | "bkash";
const TASKS: [Task, string][] = [["bill", "Cash for a bill"], ["nobill", "Cash, no bill"], ["bkash", "bKash number"]];

export default function SettlementBlocks({
 openInvoices,
 isAdmin = false,
 currentUsername = "",
 pendingCash = [],
 canAsk = false,
 trxNotes = [],
 shops = [],
 bkashSandbox = true,
 sampleData = false,
 initialInvoiceId = 0,
 initialShopId = 0,
 before,
 after,
 finder,
 aside,
}: {
 openInvoices: OpenInvoice[];
 isAdmin?: boolean;
 currentUsername?: string;
 pendingCash?: PendingCashItem[];
 /** The owner may have the AI ask the shop about a cash entry. */
 canAsk?: boolean;
 trxNotes?: TrxNoteItem[];
 shops?: { id: number; name: string }[];
 /** bKash sandbox vs live, from the server (v0.11.16): sandbox is the
  *  default — the bKash block must say so plainly. */
 bkashSandbox?: boolean;
 /** Test payments exist only on sample data. */
 sampleData?: boolean;
 initialInvoiceId?: number;
 initialShopId?: number;
 /** Server-rendered cards placed above / below the cash list, and the bill
  *  search for workspaces with more open bills than the list holds. */
 before?: ReactNode;
 after?: ReactNode;
 finder?: ReactNode;
 /** What already came in, shown beside the cash still to confirm. */
 aside?: ReactNode;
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
 const [offlineShopId, setOfflineShopId] = useState(shops.some((s) => s.id === initialShopId) ? initialShopId : (shops.length === 1 ? shops[0].id : 0));
 const [offlineAmount, setOfflineAmount] = useState("");
 const [offlineMsg, setOfflineMsg] = useState<{ ok: boolean; text: string } | null>(null);
 const [cashInvId, setCashInvId] = useState(openInvoices.some((i) => i.id === initialInvoiceId) ? initialInvoiceId : (openInvoices.length === 1 ? openInvoices[0].id : 0));
 const [cashAmount, setCashAmount] = useState("");
 const [cashMsg, setCashMsg] = useState<{ ok: boolean; text: string } | null>(null);
 const [confirmMsg, setConfirmMsg] = useState<string | null>(null), [receipt, setReceipt] = useState("");
 const [rejectReasons, setRejectReasons] = useState<Record<number, string>>({});
 const [trxInvId, setTrxInvId] = useState(openInvoices.some((i) => i.id === initialInvoiceId) ? initialInvoiceId : (openInvoices.length === 1 ? openInvoices[0].id : 0));
 const [trxNumber, setTrxNumber] = useState("");
 // A shop link without a bill means that shop has no open bill to pick.
 const [task, setTask] = useState<Task>(openInvoices.length === 0 || (initialShopId && !initialInvoiceId) ? "nobill" : "bill");
 const [showAll, setShowAll] = useState(false);
 const [rejectId, setRejectId] = useState<number | null>(null);
 const [rowError, setRowError] = useState<{ id: number; text: string } | null>(null);
 const [trxMsg, setTrxMsg] = useState<{ ok: boolean; text: string } | null>(null);

 // Selections must survive router.refresh(): if the chosen invoice was just
 // settled, go back to "choose a bill" (v0.28.0) — never silently to another
 // retailer's bill.
 const cashSelId = openInvoices.some((i) => i.id === cashInvId) ? cashInvId : 0;
 const trxSelId = openInvoices.some((i) => i.id === trxInvId) ? trxInvId : 0;
 const offlineSelId = shops.some((s) => s.id === offlineShopId) ? offlineShopId : 0;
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
 if (sel && amt > sel.remaining) { setCashMsg({ ok: false, text: `That is more than the ${formatTaka(sel.remaining)} still owed on ${sel.number}. Record only what is owed here, and the extra under “Cash, no bill”.` }); return; }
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
 setConfirmMsg(null); setReceipt("");
 setRowError(null);
 try {
 const res = await fetch("/api/payments/cash/confirm", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({ paymentId }),
 });
 const data = await res.json();
 if (res.ok) { setResolvedCash((prev) => new Set(prev).add(paymentId)); setCashMsg(null); setOfflineMsg(null); }
 if (res.ok) { setConfirmMsg(`✓ ${item.shopName} · ${item.invoiceNumber ?? "Unreferenced cash"} — ${data.message}`); setReceipt(data.receiptCode ?? ""); }
 else setRowError({ id: paymentId, text: data.error ?? "Failed" });
 refresh();
 } catch {
 setRowError({ id: paymentId, text: "Couldn't reach the server — check the connection and try again" });
 } finally {
 setBusy("");
 }
 }

 async function cashReject(item: PendingCashItem) {
 const paymentId = item.id;
 const reason = (rejectReasons[paymentId] ?? "").trim();
 if (reason.length < 4) { setRowError({ id: paymentId, text: "Write why this cash is being rejected (at least 4 characters)." }); return; }
 setBusy(`reject-${paymentId}`);
 setConfirmMsg(null); setReceipt("");
 setRowError(null);
 try {
 const res = await fetch("/api/payments/cash/reject", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({ paymentId, reason }),
 });
 const data = await res.json();
 if (res.ok) { setResolvedCash((prev) => new Set(prev).add(paymentId)); setCashMsg(null); setOfflineMsg(null); }
 if (res.ok) setConfirmMsg(`✓ ${item.shopName} · ${item.invoiceNumber ?? "Unreferenced cash"} — ${data.message}`);
 else setRowError({ id: paymentId, text: data.error ?? "Failed" });
 refresh();
 } catch {
 setRowError({ id: paymentId, text: "Couldn't reach the server — check the connection and try again" });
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

 const canRecordFor = hasInvoices || shops.length > 0;
 const more = visiblePending.length > PENDING_FIRST;
 const pendingShown = showAll ? visiblePending : visiblePending.slice(0, PENDING_FIRST);
 const fieldLabel = "block text-sm font-medium text-vault-ink";
 const hint = "text-xs leading-relaxed text-vault-muted";

 // Check cash first, with the month beside it; then write new cash down at
 // full width. With nothing to check, the month takes the whole row.
 const showVerify = visiblePending.length > 0 || Boolean(confirmMsg);
 return (
 <div className="grid grid-cols-[minmax(0,1fr)] gap-8">
 {before}
 <div className={`grid grid-cols-[minmax(0,1fr)] items-start gap-6 ${showVerify && aside ? "lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]" : ""}`}>
 {showVerify && <section id="verify" aria-labelledby="verify-h" className={"min-w-0 scroll-mt-4 overflow-hidden rounded-2xl border border-[#f0dfae] bg-surface"}>
 <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#f0dfae] bg-[#fff8e4] px-4 py-3 sm:px-5">
 <h2 id="verify-h" className="text-[1.1rem] font-bold">Cash to confirm ({visiblePending.length})</h2>
 {visiblePending.length > 0 && <Chip tone="warn">Not counted yet</Chip>}
 </header>
 <div aria-live="polite">
 {confirmMsg && <div className="border-b border-hairline bg-[#eef7f0] px-4 py-2.5 text-sm text-[#1d5b2c]"><p>{confirmMsg}</p>
 {receipt && <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1"><span>Receipt <b className="font-mono font-semibold [overflow-wrap:anywhere]">{receipt}</b></span><a className="inline-flex min-h-11 items-center font-semibold text-vault-gold hover:text-vault-goldsoft" href={`/receipts/verify?code=${encodeURIComponent(receipt)}`}>Open, print or share →</a></p>}</div>}
 </div>
 {visiblePending.length === 0 ? (
 <p className="px-4 py-4 text-sm text-vault-muted">No cash waiting for confirmation.</p>
 ) : (
 <ul className="divide-y divide-hairline">
 {pendingShown.map((p) => {
 const tooBig = p.invoiceId !== null && p.invoiceRemaining != null && p.amount > p.invoiceRemaining;
 const open = rejectId === p.id;
 return (
 <li key={p.id} className="px-4 py-3.5 sm:px-5">
 <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
 <div className="flex min-w-0 flex-1 basis-full items-center gap-3">
 <Avatar name={p.shopName} />
 <div className="min-w-0 flex-1">
 <b id={`cash-${p.id}`} className="block text-[0.98rem] font-semibold [overflow-wrap:anywhere]">{p.shopName} · {p.invoiceNumber ?? "Unreferenced cash"}</b>
 <span className="block text-[0.85rem] text-vault-muted [overflow-wrap:anywhere]">{p.recordedBy.startsWith("CASH · ") ? `Cash · ${p.recordedBy.slice(7)}` : `Reported by ${p.recordedBy || "staff"}`} · {formatDateBD(dhakaDateOf(p.createdAt))}</span>
 </div>
 <b className="shrink-0 text-right font-mono text-[1.35rem] font-bold tracking-[-0.03em] tabular-nums text-[#8a5200]">{formatTaka(p.amount)}</b>
 </div>
 {p.invoiceId === null ? <p className="min-w-0 flex-1 basis-52 text-[0.85rem] text-vault-muted">No bill named. You choose the bill after you confirm.</p>
 : p.invoiceRemaining != null && !tooBig && !p.dispute && <BillBar className="flex-1 basis-52" owes={p.invoiceRemaining} less={p.amount} kind="cash" then={isAdmin ? "after you confirm" : "after the owner confirms"} />}
 {isAdmin ? (
 <div className="ml-auto flex w-full items-center gap-1 sm:w-auto">
 {p.dispute ? <a href="/dashboard/disputes" className={`${ghostBtn} inline-flex min-h-11 flex-1 items-center justify-center sm:flex-none`}>Decide the dispute first</a> : tooBig ? <Chip tone="stop">Cannot confirm — larger than the bill</Chip> : (
 <button type="button" aria-describedby={`cash-${p.id}`} onClick={() => cashConfirm(p)} disabled={busy !== "" || refreshing}
 className={`${ghostBtn} min-h-11 flex-1 !border-[#a9d8c3] !bg-accent-soft !text-accent-panel sm:flex-none`}>
 {busy === `confirm-${p.id}` ? "Confirming…" : p.invoiceId === null ? "Confirm cash received" : "Confirm — count it as paid"}
 </button>
 )}
 <button type="button" aria-expanded={open} aria-controls={`reject-${p.id}`} aria-describedby={`cash-${p.id}`}
 onClick={() => { setRejectId(open ? null : p.id); setRowError(null); }}
 className="min-h-11 rounded-lg px-3 text-sm font-semibold text-[#8e2318] hover:bg-[#fdf1ef] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold">
 {open ? "Cancel" : "Reject…"}
 </button>
 </div>
 ) : <span className="w-full sm:w-auto"><Chip tone="warn">Recorded — waiting for owner confirmation</Chip></span>}
 </div>
 {p.check && isLive(p.check.status) ? <p className="mt-2 text-sm text-[#234a86]"><a href={askHref(p)} className="font-semibold">An AI call is asking the shop about this cash →</a></p>
 : p.check && (p.check.said !== null || p.check.disputed) ? <BothSides className="mt-3 max-w-xl" wrote={p.amount} by={p.recordedBy.startsWith("CASH · ") ? undefined : p.recordedBy || undefined} said={p.check.said} how={`AI call, ${formatDateBD(dhakaDateOf(p.check.at))}.${p.check.disputed ? " The bill is paused until you decide." : ""}`} />
 : canAsk && p.invoiceId !== null && !p.dispute && !tooBig && <p className="mt-2 text-sm text-vault-muted">{p.check && `${LAST_CHECK[p.check.outcome ?? p.check.status] ?? "The last call brought no answer."} `}<a href={askHref(p)} aria-describedby={`cash-${p.id}`} className="inline-flex min-h-11 items-center font-semibold text-vault-gold hover:text-vault-goldsoft">{p.check ? "Ask the shop again" : "Not sure? Ask the shop by AI call"} →</a></p>}
 {p.dispute && !p.check?.disputed && (
 <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 rounded-lg border border-[#ecd894] bg-[#fdf6e2] px-3 py-2 text-sm text-[#5c4200]">
 <dt className="font-semibold">{p.dispute.byRetailer ? "Retailer says" : "Dispute note"}</dt><dd className="[overflow-wrap:anywhere]">{p.dispute.amount ? `${formatTaka(p.dispute.amount)} disputed: ` : ""}“{p.dispute.reason}”</dd>
 <dt className="font-semibold">Reported</dt><dd>{formatTaka(p.amount)} by {p.recordedBy || "staff"}</dd>
 <dt className="font-semibold">{isAdmin ? "You counted" : "Owner counted"}</dt><dd>Not yet. Nothing has been taken off the bill.</dd>
 </dl>
 )}
 {tooBig && p.invoiceRemaining != null && (
 <p className="mt-1 text-xs text-[#8e2318]">
 Larger than what the bill still owes ({formatTaka(p.invoiceRemaining)}). Reject it with a reason, then record the right amount, and any extra as cash with no bill.
 </p>
 )}
 {open && (
 <form id={`reject-${p.id}`} className="mt-2 flex flex-wrap items-end gap-2 rounded-lg bg-[#f7f9f8] p-3" onSubmit={(e) => { e.preventDefault(); void cashReject(p); }}>
 <label className={`${fieldLabel} min-w-0 flex-1 basis-60`}>
 Why reject this pending cash?
 <span className="block text-xs font-normal text-vault-muted">Kept on record; it can never be confirmed afterwards.</span>
 <input
 autoFocus
 className={inputCls + " mt-1"}
 placeholder="e.g. wrong amount recorded"
 value={rejectReasons[p.id] ?? ""}
 onChange={(e) => setRejectReasons({ ...rejectReasons, [p.id]: e.target.value })}
 />
 </label>
 <button type="submit" disabled={busy !== "" || refreshing}
 className="min-h-11 w-full rounded-lg border border-[#b3261e]/50 bg-surface px-4 text-sm font-semibold text-[#8e2318] hover:bg-[#fdf1ef] disabled:cursor-not-allowed disabled:border-hairline disabled:text-vault-muted/60 sm:w-auto">
 {busy === `reject-${p.id}` ? "Rejecting…" : "Reject this pending cash"}
 </button>
 </form>
 )}
 {rowError?.id === p.id && <p role="alert" className="mt-2 text-sm text-[#b3261e]">{rowError.text}</p>}
 </li>
 );
 })}
 </ul>
 )}
 {more && (
 <div className="border-t border-hairline px-4 py-1.5">
 <button type="button" aria-expanded={showAll} onClick={() => setShowAll(!showAll)} className="min-h-11 text-sm font-semibold text-vault-gold hover:text-vault-goldsoft">
 {showAll ? "Show fewer" : `Show all ${visiblePending.length}`}
 </button>
 </div>
 )}
 </section>}
 {aside}
 </div>
 {after}

 <section id="record" aria-labelledby="record-h" className={"min-w-0 scroll-mt-4 rounded-2xl bg-[#f3f7f5] px-4 py-5 sm:px-6"}>
 <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
 <h2 id="record-h" className="text-[1.1rem] font-bold">Write down money you received <span lang="bn" className="font-normal text-vault-muted">টাকা পেয়েছি</span></h2>
 <div role="group" aria-label="What to record" className="grid w-full grid-cols-3 gap-1 rounded-lg bg-[#e2eae6] p-1 sm:w-auto">
 {TASKS.map(([k, name]) => (
 <button key={k} type="button" aria-pressed={task === k} onClick={() => setTask(k)}
 className={`min-h-11 rounded-md px-1.5 text-[0.82rem] sm:px-4 font-semibold leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold ${task === k ? "bg-surface text-vault-gold shadow-card" : "text-vault-muted hover:text-vault-ink"}`}>
 {name}
 </button>
 ))}
 </div>
 </div>
 <div>
 {finder && task !== "nobill" && <div className="mt-4">{finder}</div>}

 {task !== "nobill" && !hasInvoices && <p className="mt-4 text-sm text-vault-muted">No open invoices right now.{canRecordFor ? " Cash can still be recorded with no bill." : ""}</p>}

 {task === "bill" && hasInvoices && (
 <form className="mt-4 grid items-start gap-x-4 gap-y-3 lg:grid-cols-[minmax(0,2.3fr)_minmax(0,1fr)_auto]" onSubmit={(e) => { e.preventDefault(); void cashRecord(); }}>
 <BillPicker label="Which bill?" bills={openInvoices} value={cashSelId}
 onPick={(id) => { sessionStorage.removeItem(commandSlot("invoice")); setCashInvId(id); setCashMsg(null); }} />
 <label className={fieldLabel}>
 Cash amount in taka
 <input
 className={inputCls + " mt-1"}
 type="text"
 inputMode="numeric"
 placeholder="0"
 value={cashAmount}
 onChange={(e) => {if(cashAmount!=="")sessionStorage.removeItem(commandSlot("invoice"));setCashAmount(takaDigits(e.target.value))}}
 />
 </label>
 {/* The usual case in one tap. The person still checks it and presses Record. */}
 {cashSel && cashSel.remaining > 0 && cashAmount !== String(cashSel.remaining) && (
 <button type="button" onClick={() => { if (cashAmount !== "") sessionStorage.removeItem(commandSlot("invoice")); setCashAmount(String(cashSel.remaining)); }}
 className="inline-flex min-h-11 w-fit items-center rounded-full bg-[#d9f0e4] px-4 lg:col-span-full text-sm font-semibold text-accent-panel hover:bg-[#d3eddf] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold">
 They paid all of it: {formatTaka(cashSel.remaining)}
 </button>
 )}
 {cashOverBalance && cashSel && (
 <p role="alert" className="text-sm text-[#b3261e] lg:col-span-full">
 That is more than the {formatTaka(cashSel.remaining)} still owed on {cashSel.number}. Record {formatTaka(cashSel.remaining)} or less here, and the extra under “Cash, no bill”.
 </p>
 )}
 {cashSel && !cashOverBalance && parseTakaInput(cashAmount) > 0 && <BillBar className="max-w-xl lg:col-span-full" owes={cashSel.remaining} less={parseTakaInput(cashAmount)} kind="cash" then="after the owner confirms" />}
 <button
 type="submit"
 disabled={busy !== "" || refreshing || !cashSelId || !cashAmount || cashOverBalance}
 className={`${goldBtn} min-h-[2.9rem] w-full whitespace-nowrap lg:col-start-3 lg:row-start-1 lg:mt-6`}
 >
 {busy === "cash" ? "Recording…" : "Record cash collected"}
 </button>
 <p className={`${hint} lg:col-span-full`}>{!cashSelId ? "Choose the bill first." : !cashAmount ? "Enter the amount above first." : "Recorded under your own sign-in."} The owner must confirm it before the bill goes down.</p>
 <Result msg={cashMsg} />
 </form>
 )}

 {/* v0.11.13: Cash received offline with no invoice to attach it
     to. Same rule as the invoice Cash block — the owner must confirm
     it before it counts, and it stays listed as unreferenced cash
     until then. */}
 {task === "nobill" && (
 <form className="mt-4 grid items-start gap-x-4 gap-y-3 lg:grid-cols-[minmax(0,2.3fr)_minmax(0,1fr)_auto]" onSubmit={(e) => { e.preventDefault(); void offlineRecord(); }}>
 <label className={fieldLabel}>
 Shop — cash received offline
 <select
 className={inputCls + " mt-1"}
 value={offlineSelId}
 onChange={(e) => { sessionStorage.removeItem(commandSlot("offline"));setOfflineShopId(Number(e.target.value)); setOfflineMsg(null); }}
 >
 <option value={0}>Choose a shop</option>
 {shops.map((s) => (
 <option key={s.id} value={s.id}>
 {s.name}
 </option>
 ))}
 </select>
 </label>
 <label className={fieldLabel}>
 Amount in taka
 <input
 className={inputCls + " mt-1"}
 type="text"
 inputMode="numeric"
 placeholder="0"
 value={offlineAmount}
 onChange={(e) => {if(offlineAmount!=="")sessionStorage.removeItem(commandSlot("offline"));setOfflineAmount(takaDigits(e.target.value))}}
 />
 </label>
 <button
 type="submit"
 disabled={busy !== "" || refreshing || !offlineAmount || !offlineSelId}
 className={`${goldBtn} min-h-[2.9rem] w-full whitespace-nowrap lg:col-start-3 lg:row-start-1 lg:mt-6`}
 >
 {busy === "offline" ? "Recording…" : "Record cash received offline"}
 </button>
 <p className={`${hint} lg:col-span-full`}>{shops.length === 0 ? "No shops yet — add a shop first." : !offlineSelId ? "Choose the shop first." : !offlineAmount ? "Enter the amount above first." : "Recorded under your own sign-in."} The owner confirms it, then chooses the bill.</p>
 <Result msg={offlineMsg} />
 </form>
 )}

 {task === "bkash" && hasInvoices && (
 <form className="mt-4 grid items-start gap-x-4 gap-y-3 lg:grid-cols-[minmax(0,2.3fr)_minmax(0,1fr)_auto]" onSubmit={(e) => { e.preventDefault(); void trxNoteSave(); }}>
 {/* bKash sandbox vs live, unmistakable (v0.11.16). */}
 {sampleData && bkashSandbox && <p className="lg:col-span-full text-xs font-semibold text-[#6b4a00]">bKash is in test mode.</p>}
 <BillPicker label="Invoice — bKash note" bills={openInvoices} value={trxSelId} onPick={(id) => { setTrxInvId(id); setTrxMsg(null); }} />
 <label className={fieldLabel}>
 bKash transaction number
 <input
 className={inputCls + " mt-1"}
 placeholder="e.g. TRX9…"
 value={trxNumber}
 onChange={(e) => setTrxNumber(e.target.value)}
 />
 </label>
 <button
 type="submit"
 disabled={busy !== "" || refreshing || !trxSelId || !trxNumber.trim()}
 className={`${goldBtn} min-h-[2.9rem] w-full whitespace-nowrap lg:col-start-3 lg:row-start-1 lg:mt-6`}
 >
 {busy === "trx" ? "Saving…" : "Save transaction number"}
 </button>
 {(!trxSelId || !trxNumber.trim()) && <p className={`${hint} lg:col-span-full`}>{!trxSelId ? "Choose the bill first." : "Enter the bKash transaction number above first."}</p>}
 <p className={`${hint} lg:col-span-full`}>This is a note only: it never marks anything paid. The owner checks it against the bKash statement.</p>
 <Result msg={trxMsg} />
 </form>
 )}
 {task === "bkash" && trxNotes.length > 0 && (
 <div className="mt-4 border-t border-hairline pt-3">
 <h3 className="text-[0.8rem] font-semibold">Noted transaction numbers</h3>
 <ul className="mt-1 max-h-72 divide-y divide-hairline overflow-y-auto" tabIndex={0} aria-label="Noted transaction numbers">
 {trxNotes.map((n) => (
 <li key={n.id} className="py-2 text-sm">
 <b className="font-semibold [overflow-wrap:anywhere]">{n.trxNumber}</b> <span className="[overflow-wrap:anywhere]">{n.shopName} · {n.invoiceNumber}</span>
 <span className="block text-xs text-vault-muted">Noted by {n.recordedBy || "staff"} · {formatDateBD(dhakaDateOf(n.createdAt))}</span>
 </li>
 ))}
 </ul>
 </div>
 )}
 </div>
 </section>
 </div>
 );
}

function Result({ msg }: { msg: { ok: boolean; text: string } | null }) {
 return (
 <div aria-live="polite" className="empty:hidden lg:col-span-full">
 {msg && <p className={`rounded-lg border px-3 py-2 text-sm leading-relaxed ${msg.ok ? "border-[#bcdcc4] bg-[#eef7f0] text-[#1d5b2c]" : "border-[#f0c1ba] bg-[#fdf1ef] text-[#8e2318]"}`}>{msg.text}</p>}
 </div>
 );
}

/** v0.28.0: hundreds of bills in one native list are unusable, so a filter
 *  narrows it by number or shop. Nothing is chosen until the person picks a
 *  bill (or types enough to leave exactly one) — it used to start on the first. */
function BillPicker({ label, bills, value, onPick }: { label: string; bills: OpenInvoice[]; value: number; onPick: (id: number) => void }) {
 const [find, setFind] = useState("");
 const match = (text: string) => {
 const q = text.trim().toLowerCase();
 return q ? bills.filter((i) => i.number.toLowerCase().includes(q) || i.shopName.toLowerCase().includes(q)) : bills;
 };
 const matches = match(find);
 // The list stays short: the most overdue first, the filter reaches the rest.
 const shown = matches.slice(0, PICK_LIMIT);
 const chosen = value ? bills.find((i) => i.id === value) : undefined;
 if (chosen && !shown.includes(chosen)) shown.unshift(chosen);
 return (
 <div className={`grid min-w-0 gap-3 ${bills.length > 8 ? "lg:grid-cols-2" : ""}`}>
 {bills.length > 8 && (
 <label className="block text-sm font-medium text-vault-ink">
 Find a bill
 <input className={inputCls + " mt-1"} type="search" placeholder="Number or shop name" value={find}
 onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
 onChange={(e) => {
 const next = match(e.target.value);
 setFind(e.target.value);
 if (e.target.value.trim() && next.length === 1) onPick(next[0].id);
 else if (value && !next.some((i) => i.id === value)) onPick(0);
 }} />
 </label>
 )}
 <label className="block text-sm font-medium text-vault-ink">
 {label}
 <select className={inputCls + " mt-1"} value={value} onChange={(e) => onPick(Number(e.target.value))}>
 <option value={0}>{matches.length === 0 ? "No bill matches" : `Choose from ${matches.length} open bill${matches.length === 1 ? "" : "s"}`}</option>
 {shown.map((i) => (
 <option key={i.id} value={i.id}>
 {i.number} — {i.shopName} — {formatTaka(i.remaining)} still owed
 </option>
 ))}
 </select>
 {matches.length > PICK_LIMIT && <span className="mt-1 block text-xs font-normal text-vault-muted">The {PICK_LIMIT} most overdue are listed. Type above to find another.</span>}
 </label>
 </div>
 );
}
