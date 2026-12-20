"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { CallShop } from "./CallPanel";
// v0.16.0, P2 batch, audit J-P2-02: the input + button atoms
// live in the shared module now — this file used to carry its
// own copies.
import { inputCls, goldBtn } from "@/lib/ui";
import { formatTaka } from "@/lib/format";
import { csrfHeaders } from "@/lib/csrf-client";
import ConsentUnblockHint from "./ConsentUnblock";


interface Turn { role: "assistant" | "user"; content: string }
type Action =
 | { type: "NONE" }
 | { type: "PROMISE"; date: string; amount?: number }
 | { type: "DISPUTE"; detail?: string }
 | { type: "STOP" };


 // consentReason is the practice gate's plain-words verdict
 // (lib/consent.ts practiceConsentGate) — the same reason the server
 // enforces, shown before Start is pressed.
 type PracticeShop = CallShop & { consentReason?: string };
 export default function LiveCall({ shops, companion=false, practice=false }: { shops: PracticeShop[]; companion?:boolean; practice?:boolean }) {
 const router = useRouter();
 // Default to the first shop that can actually be called (v0.11.11,
 // review item 12): the list used to start with the disputed invoice,
 // so the demo opened blocked with a disabled Start button.
 // Selection is by invoice, not shop: one shop can have several open
 // bills in the picker, each practisable on its own.
 const [invoiceId, setInvoiceId] = useState(
 () => shops.find((s) => !s.disputed && s.permission)?.invoiceId ?? shops[0]?.invoiceId ?? 0
 );
 const [turns, setTurns] = useState<Turn[]>([]);
 const conversation=useRef({conversation:"",revision:0});
 const [live, setLive] = useState(false);
 const [busy, setBusy] = useState("");
 const [recording, setRecording] = useState(false);
 const [action, setAction] = useState<Action>({ type: "NONE" });
 const [note, setNote] = useState<string | null>(null);
 // How the conversation ended (stop / dispute / human / decline), shown
 // as an acknowledgement above the kept transcript — ending must never
 // just make the conversation vanish behind a generic note.
 const [outcome, setOutcome] = useState<string | null>(null);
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
 const [audioEnabled,enableAudio]=useState(false);
 const mounted=useRef(true);
 useEffect(()=>{
   mounted.current=true;
   return ()=>{
     mounted.current=false;
     const rec=recorder.current;
     if(rec){
       rec.onstop=null;
       rec.stream.getTracks().forEach(track=>track.stop());
     }
   };
 },[]);
 const chunks = useRef<Blob[]>([]);

 const shop = shops.find((s) => s.invoiceId === invoiceId);
 const blocked = !shop || shop.disputed || !shop.permission;

 async function speak(text: string) {
 if(!audioEnabled) return;
 try {
 const res = await fetch("/api/call/tts", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({ text }),
 });
 if (!res.ok) {
 setVoiceUnavailable(true);
 return;
 }
 const url = URL.createObjectURL(await res.blob());
 const audio = new Audio(url);
 audio.onended=audio.onerror=()=>URL.revokeObjectURL(url);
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
 setAction({type:"NONE"});
 setBusy("thinking");
 let res: Response;
 try {
 res = await fetch("/api/call/respond", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({ invoiceId: shop.invoiceId,text:history.at(-1)?.content??"",...conversation.current }),
 });
 } catch {
 setBusy("");
 setNote("The AI line could not be reached — check the connection and try again.");
 return;
 }
 const data = await res.json().catch(()=>null);
 setBusy("");
 if(!data){setNote("Connection interrupted. Refresh and check the invoice.");return;}
 if (!res.ok) {
 setNote(data.error ?? "The AI line is unavailable.");
 // The gate may have changed since this page loaded (consent
 // withdrawn, dispute opened): refresh the picker so the next
 // verdict shown is the server's current one, with its reason.
 router.refresh();
 return;
 }
 conversation.current={conversation:data.conversation,revision:data.revision};
 // v0.12.0, §16 item 8: the retailer asked to stop — permission is
 // already revoked server-side and persists. End the demo here and
 // say so plainly; the shop stays blocked until staff re-grant it.
 if (data.action?.type === "STOP") {
 const next = [...history, { role: "assistant" as const, content: data.reply }];
 setTurns(next);
 setAction({ type: "STOP" });
 // Acknowledge what the retailer actually said — a stop and a dispute
 // in one breath are both heard, not collapsed into one generic line.
 const said = (history.at(-1)?.content ?? "").toLowerCase();
 const heard: string[] = [];
 if (data.action.detail === "stop" || /stop|thamun|thamen|don'?t call|no more calls|আর ফোন|থামুন|থামেন/.test(said)) heard.push("you asked us to stop calling");
 if (data.action.detail === "dispute" || /dispute|wrong|ভুল|আপত্তি/.test(said)) heard.push("you dispute this bill");
 if (data.action.detail === "human") heard.push("you asked for a person");
 if (data.action.detail === "decline") heard.push("you do not want to agree terms now");
 if (data.action.detail === "identity") heard.push("this is not the right person or shop");
 const heardText = heard.length ? `Heard: ${heard.join(", and ")}. ` : "";
 setOutcome(heardText + (data.practice
   ? "Conversation ended. Practice only — nothing changed on the real record: no permission withdrawn, no dispute opened, no collection paused. On a real follow-up, collection on this bill would pause and a person would review it."
   : ["stop","identity"].includes(data.action.detail)
     ? "Conversation ended. Calls stopped for this shop — আর ফোন করব না. No more calls will be made to this shop until permission is given again."
     : "Conversation ended. Collection on this bill is paused and a person will review it — no payment is being asked for meanwhile."));
 setNote(null);
 setLive(false);
 // A stop/dispute in the sample scope changes the record (consent
 // withdrawn / bill disputed): refresh so the picker and its gate
 // verdict match the server instead of offering a stale start that
 // is then refused. On real records practice changed nothing and
 // the refreshed verdict is identical.
 router.refresh();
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
 conversation.current={conversation:"",revision:0};
 setTurns([]);
 setAction({ type: "NONE" });
 setNote(null);
 setOutcome(null);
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
 let stream: MediaStream|undefined;
 setBusy("permission");
 try {
 stream = await navigator.mediaDevices.getUserMedia({ audio: true });
 if(!mounted.current){stream.getTracks().forEach(t=>t.stop());return;}
 const source=stream;
 chunks.current = [];
 const rec = new MediaRecorder(stream);
 rec.ondataavailable = (e) => chunks.current.push(e.data);
 rec.onstop = async () => {
 source.getTracks().forEach((t) => t.stop());
 if (!shop) return;
 setBusy("hearing");
 try {
 const fd = new FormData();
 fd.append("audio", new Blob(chunks.current, { type: "audio/webm" }), "audio.webm");
 fd.append("invoiceId", String(shop.invoiceId));
 const res = await fetch("/api/call/asr", { headers: csrfHeaders(), method: "POST", body: fd });
 const data = await res.json();
 setBusy("");
 if (!res.ok || !data.text?.trim()) {
 setNote((data.error ?? "Could not hear that — try again.") + " You can type your reply below instead.");
 return;
 }
 setTyped(data.text);
 setNote("Check the transcript, edit any mistakes and press Send. Nothing has been agreed.");
 } catch {
   setNote("Transcription unavailable. Type your reply instead.");
 } finally {setBusy("");}
 };
 recorder.current = rec;
 setAction({type:"NONE"});
 rec.start();
 setRecording(true);
 } catch {
 setNote("Microphone access is needed for the practice conversation — or type your reply below instead.");
 stream?.getTracks().forEach(t=>t.stop());
 } finally {setBusy("");}
 }

 async function lockPromise() {
 if (!shop || action.type !== "PROMISE" || busy || recording || typed.trim()) return;
 setBusy("saving");
 try {
 const res = await fetch("/api/call/respond",{
 method:"POST",headers:{...csrfHeaders(),"Content-Type":"application/json"},
 body:JSON.stringify({invoiceId:shop.invoiceId,...conversation.current,commit:true})});
 const data = await res.json();
 setNote(res.ok ? `✓ ${data.message}` : `✕ ${data.error}`);
 if (res.ok) setAction({ type: "NONE" });
 router.refresh();
 }catch{setNote("Result unknown. Check the promise board before trying again.");}
 finally{setBusy("");}
 }


 return (
 <div className="rounded-2xl border border-vault-gold/40 bg-vault-panel p-5 text-left sm:p-6">
 <div className="flex items-center justify-between">
 <span className="font-mono text-[11px] uppercase tracking-[0.25em] text-vault-gold">{companion?"Review together":"Practice conversation"}</span>
 <span className="rounded-full bg-red-400/15 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#b3261e]">
 Bangla browser conversation
 </span>
 </div>
 {/* v0.16.0, P2 batch, audit J-P2-04: the demo disclaimer lives
     once, in the queue page's AI-demo section note above this panel
     — this amber box repeated it. The privacy disclosure below
     (where the voice goes) is a different explanation and stays. */}
 {/* v0.12.1, post-§16 owner-approved batch (audit J-P1-06, disclosure
     copy only): where the retailer's voice and words go. No
     retention/deletion job is built here — disclosure only. */}
 <p className="mt-2 text-xs leading-relaxed text-vault-muted">
 Text may go to Groq (US) for clarification. With audio enabled, Groq transcribes your voice and Google can receive replies to generate speech.
 Ask the workspace owner about retention or deletion before sharing sensitive information. This screen cannot erase provider logs. Only use audio with permission.
 </p>

 {practice
 ? <p className="mt-2 font-semibold">Practice only — this changes nothing on the real record. A stop, dispute or agreement here is role-play; record real outcomes from Who to contact.</p>
 : <p className="mt-2 font-semibold">Sample workspace — a stop or dispute acts on the sample records immediately. A promise needs a separate save.</p>}
 {!companion && <label className="my-2 flex min-h-11 items-center gap-2 text-sm">
   <input type="checkbox" className="accent-vault-gold" disabled={live || !!busy} checked={audioEnabled} onChange={e=>enableAudio(e.target.checked)}/>
   Enable microphone and spoken replies with permission
 </label>}
 <label className="mt-4 block text-xs font-semibold uppercase tracking-wider text-vault-muted">
 {companion?"Review this invoice":<>Shop for the practice conversation</>}
 <select disabled={live || !!busy || companion}
 className={inputCls + " mt-2"}
 value={invoiceId}
 onChange={(e) => { setInvoiceId(Number(e.target.value)); setTurns([]); setLive(false); setNote(null); setOutcome(null); }}
 >
 {shops.map((s) => (
 <option key={s.invoiceId} value={s.invoiceId} className="text-black">
 {s.shopName} — {s.number} — {formatTaka(s.remaining ?? s.amount)} still owed{(s.remaining ?? s.amount) < s.amount ? ` (of ${formatTaka(s.amount)})` : ""}{s.dueDate ? ` · due ${s.dueDate}` : ""}{s.disputed ? " · disputed" : ""}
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
 <p className="mt-4 rounded-xl border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-[#b3261e]">
 Dispute open — the Gate blocks this call.
 </p>
 )}
 {shop && !shop.permission && !shop.disputed && (
 <div className="mt-4 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-[#7a5500]">
 <p>No permission — calls blocked for this shop.</p>
 {/* The gate reason in full for a sample grant outside its scope
     (the hint below would mislabel it staff-only); other states
     are already explained by the hint. */}
 {shop.consentReason && shop.consentLabel.startsWith("Sample") && <p className="mt-1">{shop.consentReason}</p>}
 <ConsentUnblockHint state={shop.consentBlockedState} withdrawnAt={shop.consentWithdrawnAt} className="mt-1" />
 </div>
 )}

 {!live ? (
 <>
 <button onClick={start} disabled={blocked || busy !== ""} className={`${goldBtn} mt-4 w-full`}>
 {busy ? "Connecting…" : companion ? "Start typed review together" : turns.length ? "Start again — talk to the AI" : "Start the practice conversation — talk to the AI"}
 </button>
 {blocked && (
 <p className="mt-2 text-xs leading-relaxed text-vault-muted">
 {shop?.disputed
 ? "Disabled — a dispute is open on this invoice. Pick another shop to practise with."
 : !shop?.permission
 ? "Disabled — calls are paused for this shop. Pick another shop to practise with."
 : "Pick a shop above to practise with."}
 </p>
 )}
 </>
 ) : (
 <>
 <div className="mt-4 max-h-80 space-y-3 overflow-y-auto pr-1">
 {turns.map((t, i) => (
 <div key={i} className={t.role === "assistant" ? "pr-8" : "pl-8 text-right"}>
 <p className={`inline-block rounded-2xl px-4 py-2.5 text-[15px] leading-relaxed ${
 t.role === "assistant" ? "bg-vault-gold/15 text-left" : "bg-black/[0.03] text-left"
 }`}>
 {t.content}
 </p>
 </div>
 ))}
 {busy && <p className="text-sm text-vault-muted">{busy === "hearing" ? "Listening…" : "Thinking…"}</p>}
 </div>

 {voiceUnavailable && (
 <p className="mt-2 text-xs font-semibold text-[#7a5500]">
 Voice unavailable — text continues.
 </p>
 )}

 {audioEnabled && <button
 onClick={toggleMic}
 disabled={busy !== "" || (!recording && !!typed.trim())}
 className={`mt-4 w-full rounded-lg px-5 py-3 text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:bg-black/[0.06] disabled:text-vault-muted/60 ${
 recording ? "bg-red-400 text-[#2b0603]" : "bg-vault-gold text-white hover:bg-vault-goldsoft"
 }`}
 >
 {recording ? "● Recording — stop and transcribe" : "🎤 Tap and speak (Bangla or English)"}
 </button>}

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
 disabled={busy !== "" || recording}
 />
 <button type="submit" disabled={busy !== "" || recording || !typed.trim()} className={`${goldBtn} shrink-0 whitespace-nowrap`}>
 Send
 </button>
 </form>

 {action.type === "PROMISE" && practice && (<p className="mt-3 text-sm font-semibold">Practice agreement — not saved. On a real follow-up this becomes a proposal the retailer confirms themselves.</p>)}
 {action.type === "PROMISE" && !practice && (
 <button disabled={!!busy || recording || !!typed.trim()} onClick={lockPromise} className="mt-3 w-full rounded-lg bg-emerald-400 px-5 py-2.5 text-sm font-bold text-[#062b16]">
 {action.amount && action.amount > 0 && action.amount < (shop?.remaining ?? shop?.amount ?? 0)
 ? `Lock a partial promise — ${formatTaka(action.amount)} on ${action.date} (${formatTaka((shop?.remaining ?? shop?.amount ?? 0) - action.amount)} outside this promise. Balance unchanged)`
 : `Lock the promise — ${formatTaka(action.amount && action.amount > 0 ? action.amount : (shop?.remaining ?? shop?.amount ?? 0))} on ${action.date}`}
 </button>
 )}
 <button
 disabled={!!busy || recording}
 onClick={() => { setTyped(""); setLive(false); setAction({ type: "NONE" }); setOutcome("Conversation ended. The transcript stays below — start again whenever you are ready."); }}
 className="mt-3 w-full rounded-lg border border-hairline px-5 py-2 text-sm font-semibold text-vault-ink/70"
 >
 End call
 </button>
 </>
 )}
 {!live && turns.length > 0 && (
 <div className="mt-4">
 {outcome && <p role="status" className="rounded-xl border border-vault-gold/40 bg-vault-gold/10 px-4 py-3 text-sm font-semibold leading-relaxed">{outcome}</p>}
 <p className="mt-3 text-xs font-semibold uppercase tracking-wider text-vault-muted">Conversation transcript</p>
 <div className="mt-2 max-h-80 space-y-3 overflow-y-auto pr-1" aria-label="Conversation transcript">
 {turns.map((t, i) => (
 <div key={i} className={t.role === "assistant" ? "pr-8" : "pl-8 text-right"}>
 <p className={`inline-block rounded-2xl px-4 py-2.5 text-[15px] leading-relaxed ${t.role === "assistant" ? "bg-vault-gold/15 text-left" : "bg-black/[0.03] text-left"}`}>{t.content}</p>
 </div>
 ))}
 </div>
 <button type="button" onClick={() => { setTurns([]); setOutcome(null); setNote(null); }} className="mt-2 min-h-11 text-sm font-semibold text-vault-gold">Clear transcript</button>
 </div>
 )}
 {note && <p className="mt-3 text-sm leading-relaxed text-vault-ink/75">{note}</p>}
 <p className="mt-3 text-xs text-vault-muted">
 {companion?"Only enter the retailer’s own words while they are present. Review amount and date together.":"You are the retailer here — answer the AI, agree a day, watch it offer to lock the promise."}
 </p>
 </div>
 );
}
