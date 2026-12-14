"use client";
import { useEffect, useRef, useState } from "react";
import { csrfHeaders } from "@/lib/csrf-client";

export interface LatestCall {
 status: string;
 outcome: string;
 createdAt: string;
}

const OUTCOME_LABEL: Record<string, string> = {
 promise_locked: "Promise locked on the call ✓",
 dispute: "Dispute raised — a person reviews it",
 opted_out: "Retailer asked not to be called again",
 promise_blocked: "Agreed, but the lock needs a person to check",
 completed: "Call completed",
 no_answer: "No answer",
 busy: "Line busy",
 failed: "Call failed",
 canceled: "Call cancelled",
};

const LIVE = ["queued", "ringing", "in-progress"];

// "Call by phone" for one queue row. Places a real Twilio call through
// POST /api/call/outbound (staff session via the Responsible-AI panel login),
// then polls the call log until the call ends and shows the outcome.
// Nothing here dials anything itself — the server does the calling.
export default function PhoneCallButton({
 invoiceId,
 permission,
 latestCall,
}: {
 invoiceId: number;
 permission: boolean;
 latestCall: LatestCall | null;
}) {
 const [busy, setBusy] = useState(false);
 const [call, setCall] = useState<LatestCall | null>(latestCall);
 const [note, setNote] = useState<string | null>(null);
 const timer = useRef<ReturnType<typeof setInterval> | null>(null);

 useEffect(() => {
 return () => {
 if (timer.current) clearInterval(timer.current);
 };
 }, []);

 function stopPolling() {
 if (timer.current) {
 clearInterval(timer.current);
 timer.current = null;
 }
 }

 async function poll() {
 try {
 const r = await fetch(`/api/calls?invoiceId=${invoiceId}`);
 const d = await r.json();
 const latest = d.calls?.[0] as LatestCall | undefined;
 if (latest) setCall(latest);
 if (latest && !LIVE.includes(latest.status)) stopPolling();
 } catch {
 stopPolling();
 }
 }

 async function start() {
 setBusy(true);
 setNote(null);
 const res = await fetch("/api/call/outbound", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({ invoiceId }),
 });
 const data = await res.json().catch(() => ({}));
 setBusy(false);
 if (!res.ok) {
 setNote(data.error ?? "The call could not be placed.");
 return;
 }
 setCall({ status: data.status ?? "queued", outcome: "", createdAt: new Date().toISOString() });
 timer.current = setInterval(poll, 4000);
 }

 const live = call && LIVE.includes(call.status);
 const outcomeLabel = call?.outcome ? OUTCOME_LABEL[call.outcome] ?? call.outcome : null;

 return (
 <div className="mt-1.5">
 <div className="flex flex-wrap items-center gap-2">
 <button
 onClick={start}
 disabled={busy || !permission || live === true}
 className="rounded-full border border-vault-gold/50 px-4 py-2 text-xs font-bold text-vault-gold transition-colors hover:bg-vault-gold hover:text-vault-ink disabled:cursor-not-allowed disabled:border-hairline disabled:bg-black/[0.06] disabled:text-vault-muted/60 inline-flex min-h-[44px] items-center"
 >
 {busy ? "Placing the call…" : "📞 Call by phone"}
 </button>
 {!permission && <span className="text-[11px] text-[#7a5500]">No permission — calls blocked</span>}
 {live && <span className="text-[11px] text-vault-muted">On the phone — {call?.status}…</span>}
 {!live && outcomeLabel && <span className="text-[11px] text-accent">{outcomeLabel}</span>}
 {!live && call && !outcomeLabel && call.status === "queued" && (
 <span className="text-[11px] text-vault-muted">Call queued…</span>
 )}
 </div>
 {note && <p className="mt-1 text-[11px] leading-relaxed text-[#b3261e]">{note}</p>}
 </div>
 );
}
