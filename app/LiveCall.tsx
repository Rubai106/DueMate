"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { CallShop } from "./CallPanel";

interface Turn { role: "assistant" | "user"; content: string }
type Action =
 | { type: "NONE" }
 | { type: "PROMISE"; date: string; amount?: number }
 | { type: "DISPUTE"; detail?: string }
 | { type: "STOP" };

const inputCls =
 "w-full min-w-0 rounded-lg bg-vault-navy3 border border-[rgba(169,178,204,0.28)] px-3 py-2 text-sm text-vault-ink placeholder:text-vault-muted/60 focus:outline-none focus:border-vault-gold";
const goldBtn =
 "rounded-lg bg-vault-gold px-5 py-2.5 text-sm font-bold text-[#231600] transition-colors hover:bg-vault-goldsoft disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40";
const fmt = (n: number) => "৳" + n.toLocaleString("en-IN");

 export default function LiveCall({ shops }: { shops: CallShop[] }) {
 const router = useRouter();
 // Default to the first shop that can actually be called (v0.11.11,
 // review item 12): the list used to start with the disputed invoice,
 // so the demo opened blocked with a disabled Start button.
 const [shopId, setShopId] = useState(
 () => shops.find((s) => !s.disputed && s.permission)?.shopId ?? shops[0]?.shopId ?? 0
 );
 const [turns, setTurns] = useState<Turn[]>([]);
 const [live, setLive] = useState(false);
 const [busy, setBusy] = useState("");
 const [recording, setRecording] = useState(false);
 const [action, setAction] = useState<Action>({ type: "NONE" });
 const [note, setNote] = useState<string | null>(null);
 // v0.12.0, §16 item 17 — typed fallback: when the microphone is
 // denied, broken, or the hall is too noisy, the retailer can type
 // instead. The typed words travel the exact same path as transcribed
 // speech (POST /api/call/respond), so the stop-request, repeat-back
 // and promise gates all apply identically.
 const [typed, setTyped] = useState("");
 // v0.13.0, Batch 2 (audit J-P0-03): TTS failure is stated on
 // screen instead of swallowed — "Voice unavailable — text
 // continues." The text is already on screen, so the demo goes on.
 const [voiceUnavailable, setVoiceUnavailable] = useState(false);
 const recorder = useRef<MediaRecorder | null>(null);
 const chunks = useRef<Blob[]>([]);

 const shop = shops.find((s) => s.shopId === shopId);
 const blocked = !shop || shop.disputed || !shop.permission;

 async function speak(text: string) {
 try {
 const res = await fetch("/api/call/tts", {
 method: "POST",
 headers: { "Content-Type": "application/json" },
 body: JSON.stringify({ text }),
 });
 if (!res.ok) {
 setVoiceUnavailable(true);
 return;
 }
 const url = URL.createObjectURL(await res.blob());
 const audio = new Audio(url);
 await audio.play();
 setVoiceUnavailable(false);
 } catch {
 // Voice is a bonus; the text is already on screen — but the
 // failure is stated, never silent (v0.13.0, J-P0-03).
 setVoiceUnavailable(true);
 }
 }

 async function respond(history: Turn[]) {
 if (!shop) return;
 setBusy("thinking");
 let res: Response;
 try {
 res = await fetch("/api/call/respond", {
 method: "POST",
 headers: { "Content-Type": "application/json" },
 body: JSON.stringify({ invoiceId: shop.invoiceId, history }),
 });
 } catch {
 setBusy("");
 setNote("The AI line could not be reached — check the connection and try again.");
 return;
 }
 const data = await res.json();
 setBusy("");
 if (!res.ok) {
 setNote(data.error ?? "The AI line is unavailable.");
 return;
 }
 // v0.12.0, §16 item 8: the retailer asked to stop — permission is
 // already revoked server-side and persists. End the demo here and
 // say so plainly; the shop stays blocked until staff re-grant it.
 if (data.action?.type === "STOP") {
 const next = [...history, { role: "assistant" as const, content: data.reply }];
 setTurns(next);
 setAction({ type: "STOP" });
 setNote("Calls stopped for this shop — আর ফোন করব না. No more calls will be made to this shop until permission is given again.");
 setLive(false);
 speak(data.reply);
 return;
 }
 const next = [...history, { role: "assistant" as const, content: data.reply }];
 setTurns(next);
 setAction(data.action ?? { type: "NONE" });
 speak(data.reply);
 }

 // Typed turn (v0.12.0, §16 item 17): the same conversation as a
 // spoken turn, typed instead — including a typed stop request,
 // which revokes permission exactly like a spoken one.
 async function sendTyped() {
 const text = typed.trim();
 if (!shop || !text || busy !== "") return;
 setTyped("");
 const history = [...turns, { role: "user" as const, content: text }];
 setTurns(history);
 await respond(history);
 }

 async function start() {
 setTurns([]);
 setAction({ type: "NONE" });
 setNote(null);
 setVoiceUnavailable(false);
 setLive(true);
 await respond([]);
 }

 async function toggleMic() {
 if (recording) {
 recorder.current?.stop();
 setRecording(false);
 return;
 }
 try {
 const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
 chunks.current = [];
 const rec = new MediaRecorder(stream);
 rec.ondataavailable = (e) => chunks.current.push(e.data);
 rec.onstop = async () => {
 stream.getTracks().forEach((t) => t.stop());
 if (!shop) return;
 setBusy("hearing");
 const fd = new FormData();
 fd.append("audio", new Blob(chunks.current, { type: "audio/webm" }), "audio.webm");
 fd.append("invoiceId", String(shop.invoiceId));
 const res = await fetch("/api/call/asr", { method: "POST", body: fd });
 const data = await res.json();
 setBusy("");
 if (!res.ok || !data.text?.trim()) {
 setNote((data.error ?? "Could not hear that — try again.") + " You can type your reply below instead.");
 return;
 }
 const history = [...turns, { role: "user" as const, content: data.text }];
 setTurns(history);
 await respond(history);
 };
 recorder.current = rec;
 rec.start();
 setRecording(true);
 } catch {
 setNote("Microphone access is needed for the demo call — or type your reply below instead.");
 }
 }

 async function lockPromise() {
 if (!shop || action.type !== "PROMISE") return;
 // v0.12.0, §16 item 6 — REMAINING balance, never the original
 // invoice amount. A partially-paid invoice locks only what is
 // still owed; the server re-checks against the outstanding balance,
 // but the demo must never offer the full original amount.
 const remaining = shop.remaining ?? shop.amount;
 const amount = action.amount && action.amount > 0 ? Math.min(action.amount, remaining) : remaining;
 const res = await fetch("/api/promises", {
 method: "POST",
 headers: { "Content-Type": "application/json" },
 body: JSON.stringify({ invoiceId: shop.invoiceId, amount, promisedDate: action.date }),
 });
 const data = await res.json();
 setNote(res.ok ? `✓ ${data.message}` : `✕ ${data.error}`);
 if (res.ok) setAction({ type: "NONE" });
 router.refresh();
 }

 async function raiseDispute() {
 if (!shop) return;
 // The dispute is raised in the retailer's own words (their last turn on
 // the call), not a canned line — a person reads what they actually said.
 const detail = action.type === "DISPUTE" ? (action.detail ?? "").trim() : "";
 const res = await fetch("/api/disputes", {
 method: "POST",
 headers: { "Content-Type": "application/json" },
 body: JSON.stringify({
 invoiceId: shop.invoiceId,
 category: "OTHER",
 reason: detail ? `Retailer during the AI call: "${detail}"` : "Raised during the AI call",
 }),
 });
 const data = await res.json();
 setNote(res.ok ? data.message : data.error);
 if (res.ok) { setAction({ type: "NONE" }); setLive(false); }
 router.refresh();
 }

 return (
 <div className="rounded-2xl border border-vault-gold/40 bg-vault-panel p-5 text-left sm:p-6">
 <div className="flex items-center justify-between">
 <span className="font-mono text-[11px] uppercase tracking-[0.25em] text-vault-gold">Demo voice call</span>
 <span className="rounded-full bg-red-400/15 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-red-300">
 Real AI · speaks Bangla
 </span>
 </div>
 <p className="mt-3 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
 Demo — browser only, not a phone call. You play the retailer here;
 the AI is real, the call is not a phone call.
 </p>
 {/* v0.12.1, post-§16 owner-approved batch (audit J-P1-06, disclosure
     copy only): where the retailer's voice and words go. No
     retention/deletion job is built here — disclosure only. */}
 <p className="mt-2 text-xs leading-relaxed text-vault-muted">
 Your voice and words go to Groq (US) so DueMate can hear and answer
 you, and the reply text goes to Google to make the spoken voice.
 Service logs may be kept for up to 30 days.
 </p>

 <label className="mt-4 block text-xs font-semibold uppercase tracking-wider text-vault-muted">
 Shop for the demo call
 <select
 className={inputCls + " mt-2"}
 value={shopId}
 onChange={(e) => { setShopId(Number(e.target.value)); setTurns([]); setLive(false); setNote(null); }}
 >
 {shops.map((s) => (
 <option key={s.shopId} value={s.shopId} className="text-black">
 {s.shopName} — {s.number} — {fmt(s.remaining ?? s.amount)}{(s.remaining ?? s.amount) < s.amount ? ` left of ${fmt(s.amount)}` : ""}
 </option>
 ))}
 </select>
 </label>

 {/* v0.15.1, Batch 4, audit J-P1-07: the consent line sits under the
     shop picker and above the start button — staff read how the
     permission was granted before placing the call, not after. */}
 {shop && (
 <p className="mt-2 text-xs leading-relaxed text-vault-muted">
 Consent — {shop.consentLabel}
 </p>
 )}

 {shop?.disputed && (
 <p className="mt-4 rounded-xl border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-red-200">
 Dispute open — the Gate blocks this call.
 </p>
 )}
 {shop && !shop.permission && !shop.disputed && (
 <p className="mt-4 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
 No permission — calls blocked for this shop.
 </p>
 )}

 {!live ? (
 <>
 <button onClick={start} disabled={blocked || busy !== ""} className={`${goldBtn} mt-4 w-full`}>
 {busy ? "Connecting…" : "📞 Start the demo call — talk to the AI"}
 </button>
 {blocked && (
 <p className="mt-2 text-xs leading-relaxed text-vault-muted">
 {shop?.disputed
 ? "Disabled — a dispute is open on this invoice. Pick another shop to try the demo."
 : !shop?.permission
 ? "Disabled — calls are paused for this shop. Pick another shop to try the demo."
 : "Pick a shop above to try the demo."}
 </p>
 )}
 </>
 ) : (
 <>
 <div className="mt-4 max-h-80 space-y-3 overflow-y-auto pr-1">
 {turns.map((t, i) => (
 <div key={i} className={t.role === "assistant" ? "pr-8" : "pl-8 text-right"}>
 <p className={`inline-block rounded-2xl px-4 py-2.5 text-[15px] leading-relaxed ${
 t.role === "assistant" ? "bg-vault-gold/15 text-left" : "bg-white/8 text-left"
 }`}>
 {t.content}
 </p>
 </div>
 ))}
 {busy && <p className="text-sm text-vault-muted">{busy === "hearing" ? "Listening…" : "Thinking…"}</p>}
 </div>

 {voiceUnavailable && (
 <p className="mt-2 text-xs font-semibold text-amber-200/90">
 Voice unavailable — text continues.
 </p>
 )}

 <button
 onClick={toggleMic}
 disabled={busy !== ""}
 className={`mt-4 w-full rounded-lg px-5 py-3 text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40 ${
 recording ? "bg-red-400 text-[#2b0603]" : "bg-vault-gold text-[#231600] hover:bg-vault-goldsoft"
 }`}
 >
 {recording ? "● Recording — tap to send" : "🎤 Tap and speak (Bangla or English)"}
 </button>

 {/* Typed fallback (v0.12.0, §16 item 17): no mic? Type as the
     retailer instead. Same conversation, same gates — a typed
     "আর ফোন করবেন না" stops calls exactly like a spoken one. */}
 <form
 onSubmit={(e) => { e.preventDefault(); void sendTyped(); }}
 className="mt-3 flex gap-2"
 >
 <input
 className={inputCls}
 value={typed}
 onChange={(e) => setTyped(e.target.value)}
 placeholder="No mic? Type as the retailer instead…"
 aria-label="Type your reply as the retailer"
 disabled={busy !== ""}
 />
 <button type="submit" disabled={busy !== "" || !typed.trim()} className={`${goldBtn} shrink-0 whitespace-nowrap`}>
 Send
 </button>
 </form>

 {action.type === "PROMISE" && (
 <button onClick={lockPromise} className="mt-3 w-full rounded-lg bg-emerald-400 px-5 py-2.5 text-sm font-bold text-[#062b16]">
 {action.amount && action.amount > 0 && action.amount < (shop?.remaining ?? shop?.amount ?? 0)
 ? `Lock a partial promise — ${fmt(action.amount)} on ${action.date} (${fmt((shop?.remaining ?? shop?.amount ?? 0) - action.amount)} still outstanding)`
 : `Lock the promise — ${fmt(shop?.remaining ?? shop?.amount ?? 0)} on ${action.date}`}
 </button>
 )}
 {action.type === "DISPUTE" && (
 <button onClick={raiseDispute} className="mt-3 w-full rounded-lg bg-red-400 px-5 py-2.5 text-sm font-bold text-[#2b0603]">
 Raise the dispute — hand to a person
 </button>
 )}
 <button
 onClick={() => { setLive(false); setTurns([]); setAction({ type: "NONE" }); }}
 className="mt-3 w-full rounded-lg border border-[rgba(169,178,204,0.28)] px-5 py-2 text-sm font-semibold text-vault-ink/70"
 >
 End call
 </button>
 </>
 )}
 {note && <p className="mt-3 text-sm leading-relaxed text-vault-ink/75">{note}</p>}
 <p className="mt-3 text-xs text-vault-muted">
 You are the retailer here — answer the AI, agree a day, watch it offer to lock the promise.
 </p>
 </div>
 );
}
