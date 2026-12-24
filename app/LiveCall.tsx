"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { NoPermission, pickBills, pickNote, type CallShop } from "./CallPanel";
// v0.16.0, P2 batch, audit J-P2-02: the input + button atoms
// live in the shared module now — this file used to carry its
// own copies.
import { inputCls, goldBtn, ghostBtn } from "@/lib/ui";
import { formatTaka } from "@/lib/format";
import { csrfHeaders } from "@/lib/csrf-client";
import { formatDateBD } from "@/lib/dates";
import { Chip, Disclosure } from "./dashboard/kit";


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
 /** Things a shop often says. Each fills the reply box; the user still sends it. */
const REPLIES = (owed: number): [label: string, bangla: string][] => [
 [`I will pay ${formatTaka(Math.min(5000, owed))} tomorrow`, `আগামীকাল ${formatTaka(Math.min(5000, owed)).replace("৳", "")} টাকা দেব`],
 ["Yes, that is right", "হ্যাঁ"], ["I cannot pay now", "এখন দিতে পারব না"], ["I already paid", "আমি টাকা দিয়ে দিয়েছি"],
 ["The bill is wrong", "বিলটা ভুল আছে"], ["Let me talk to the owner", "মালিকের সাথে কথা বলতে চাই"], ["Do not call me again", "আর ফোন করবেন না"],
];
const EXAMPLE: Turn[] = [{ role: "assistant", content: "আসসালামু আলাইকুম। বিলটা নিয়ে কথা বলতে পারি?" }, { role: "user", content: "আগামীকাল কিছু টাকা দেব।" }, { role: "assistant", content: "কত টাকা দেবেন?" }];

/** `closed` is why no conversation can start in this workspace, in words. */
export default function LiveCall({ shops, companion=false, practice=false, closed=null, ai }: { shops: PracticeShop[]; companion?:boolean; practice?:boolean; closed?: string | null; ai?: React.ReactNode }) {
 const router = useRouter();
 // Default to the first shop that can actually be called (v0.11.11,
 // review item 12): the list used to start with the disputed invoice,
 // so the demo opened blocked with a disabled Start button.
 // Selection is by invoice, not shop: one shop can have several open
 // bills in the picker, each practisable on its own.
 const [invoiceId, setInvoiceId] = useState(
 () => shops.find((s) => !s.disputed && s.permission)?.invoiceId ?? shops[0]?.invoiceId ?? 0
 );
 const [find, setFind] = useState("");
 const { list, found } = pickBills(shops, find, invoiceId);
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
 // What the fixed rules took from the retailer's words, for the side panel.
 const [heardList, setHeardList] = useState<string[]>([]);
 const box = useRef<HTMLDivElement>(null), reply = useRef<HTMLInputElement>(null);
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
 const blocked = !shop || shop.disputed || !shop.permission || !!closed;
 const owed = shop?.remaining ?? shop?.amount ?? 0;
 useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }); }, [turns, busy, live]);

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
 setHeardList(heard);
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
 setHeardList([]);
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


 const bubble = (t: Turn, i: number) => (
 <li key={i} className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-[0.98rem] leading-relaxed ${t.role === "assistant" ? "justify-self-start rounded-bl-sm border border-hairline bg-surface" : "justify-self-end rounded-br-sm bg-accent-deep text-white"}`}><span className="sr-only">{t.role === "assistant" ? "AI: " : "Retailer: "}</span>{t.content}</li>
 );
 const bubbles = turns.map(bubble);
 const fact = "border-l-4 py-1 pl-3";

 return (
 <section aria-label="Practice conversation" className="grid items-start gap-6 text-left lg:grid-cols-[minmax(0,1fr)_20rem]">
 <div className="min-w-0 overflow-hidden rounded-2xl border border-hairline bg-surface">
 <header className="flex min-h-14 flex-wrap items-center justify-between gap-2 border-b border-hairline px-4 py-2.5">
 <h2 className="text-[1.05rem] font-bold">{companion?"Review together":"Practice conversation"}</h2>
 {live ? <button
 disabled={!!busy || recording}
 onClick={() => { setTyped(""); setLive(false); setAction({ type: "NONE" }); setOutcome("Conversation ended. The transcript stays below — start again whenever you are ready."); }}
 className={`${ghostBtn} min-h-11`}
 >
 End call
 </button> : <span className="max-sm:hidden"><Chip>Bangla browser conversation</Chip></span>}
 </header>
 {!live && outcome && <p role="status" className="border-b border-[#bcdcc4] bg-[#eef7f0] px-4 py-3 text-[0.95rem] leading-relaxed text-[#1d5b2c]">{outcome}</p>}
 <div ref={box} aria-live="polite" className={`overflow-y-auto bg-[#f3f7f5] p-4 sm:h-[22rem] sm:p-5 ${live || turns.length ? "h-[19rem]" : ""}`}>
 {!live && turns.length > 0 && <div className="mb-3 flex items-center justify-between gap-3"><p className="text-sm font-semibold text-vault-muted">Conversation transcript</p>
 <button type="button" onClick={() => { setTurns([]); setOutcome(null); setNote(null); setHeardList([]); }} className="min-h-11 text-sm font-semibold text-vault-gold">Clear transcript</button></div>}
 {!live && turns.length === 0
 ? <><p className="mb-3 text-center text-sm font-semibold text-vault-muted">Example</p><ol lang="bn" className="grid gap-2.5 opacity-75">{EXAMPLE.map(bubble)}</ol></>
 : <ol lang="bn" className="grid gap-2.5">{bubbles}</ol>}
 {busy && live && <p lang="en" className="mt-2.5 text-sm text-vault-muted">{busy === "hearing" ? "Listening…" : busy === "saving" ? "Saving…" : "Thinking…"}</p>}
 </div>

 <div className="border-t border-hairline p-4">
 {voiceUnavailable && (
 <p className="mb-2 text-xs font-semibold text-[#7a5500]">
 Voice unavailable — text continues.
 </p>
 )}
 {!live ? (
 <>
 {closed && <p role="note" className="mb-3 rounded-lg border border-[#ecd894] bg-[#fdf6e2] px-4 py-3 text-[0.95rem] text-[#5c4200]">{closed}</p>}
 <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
 <button onClick={start} disabled={blocked || busy !== ""} className={`${goldBtn} min-h-12 !text-[0.98rem]`}>
 {busy ? "Connecting…" : companion ? "Start typed review together" : turns.length ? "Start again" : "Start the practice conversation"}
 </button>
 {!companion && <label className="flex min-h-11 items-center gap-2.5 text-[0.95rem]">
   <input type="checkbox" className="h-5 w-5 accent-vault-gold" disabled={live || !!busy} checked={audioEnabled} onChange={e=>enableAudio(e.target.checked)}/>
   Use microphone and voice
 </label>}
 </div>
 {blocked && !closed && (
 <p className="mt-2 text-sm leading-relaxed text-vault-muted">
 {shop?.disputed
 ? "Pick another shop to practise with."
 : !shop?.permission
 ? shops.some((s) => s.permission && !s.disputed) ? "Pick another shop to practise with." : "No shop here has given call permission yet, so practice cannot start."
 : "Pick a shop to practise with."}
 </p>
 )}
 </>
 ) : (
 <>
 {/* Situations to try. A chip only fills the box, so the words can be changed before Send. */}
 {!companion && <div role="group" aria-label="Try saying" className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 pb-1 sm:flex-wrap [scrollbar-width:none]">
 {REPLIES(owed).map(([label, bn]) => <button key={label} type="button" disabled={busy !== "" || recording} onClick={() => { setTyped(bn); reply.current?.focus(); }} className={`min-h-11 whitespace-nowrap rounded-full border px-4 text-[0.92rem] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold disabled:text-vault-muted/60 ${typed === bn ? "border-vault-gold bg-[#eef8f2] text-vault-gold" : "border-hairline hover:border-vault-gold"}`}>{label}</button>)}
 </div>}
 {/* Typed fallback (v0.12.0, §16 item 17): no mic? Type as the
     retailer instead. Same conversation, same gates — a typed
     "আর ফোন করবেন না" stops calls exactly like a spoken one. */}
 <form
 onSubmit={(e) => { e.preventDefault(); void sendTyped(); }}
 className="flex gap-2"
 >
 <input
 ref={reply}
 className={inputCls}
 value={typed}
 onChange={(e) => setTyped(e.target.value)}
 placeholder="No mic? Type as the retailer instead…"
 aria-label="Type your reply as the retailer"
 disabled={busy !== "" || recording}
 />
 <button type="submit" disabled={busy !== "" || recording || !typed.trim()} className={`${goldBtn} min-h-11 shrink-0 whitespace-nowrap`}>
 Send
 </button>
 </form>
 {audioEnabled && <button
 onClick={toggleMic}
 disabled={busy !== "" || (!recording && !!typed.trim())}
 className={`${ghostBtn} mt-3 min-h-11 ${recording ? "border-[#8e2318] text-[#8e2318]" : ""}`}
 >
 {recording ? "● Recording — stop and transcribe" : "Tap and speak (Bangla or English)"}
 </button>}
 {action.type === "PROMISE" && !practice && (
 <button disabled={!!busy || recording || !!typed.trim()} onClick={lockPromise} className={`${goldBtn} mt-3 min-h-11`}>
 {action.amount && action.amount > 0 && action.amount < (shop?.remaining ?? shop?.amount ?? 0)
 ? `Lock a partial promise — ${formatTaka(action.amount)} on ${formatDateBD(action.date)} (${formatTaka((shop?.remaining ?? shop?.amount ?? 0) - action.amount)} outside this promise. Balance unchanged)`
 : `Lock the promise — ${formatTaka(action.amount && action.amount > 0 ? action.amount : (shop?.remaining ?? shop?.amount ?? 0))} on ${formatDateBD(action.date)}`}
 </button>
 )}
 </>
 )}
 {note && <p role="status" className="mt-3 text-[0.95rem] leading-relaxed text-vault-ink">{note}</p>}
 {/* v0.12.1, post-§16 owner-approved batch (audit J-P1-06, disclosure
     copy only): where the retailer's voice and words go. v0.28.0: the
     fact stays in view, the detail is one tap away. */}
 <p className="mt-3 text-sm text-vault-muted">{practice && <>This changes nothing on the real record. </>}Text may go to Groq (US).</p>
 <Disclosure summary="Privacy"><p>With audio on, Groq transcribes your voice and Google can receive replies to make speech. Ask the workspace owner about retention or deletion before sharing sensitive information. This screen cannot erase provider logs. Only use audio with permission.</p></Disclosure>
 {companion && <p className="mt-3 text-xs text-vault-muted">Only enter the retailer’s own words while they are present. Review amount and date together.</p>}
 </div>
 </div>

 <div className="grid min-w-0 gap-6">
 <div className="rounded-2xl border border-hairline p-5">
 {shop && <><p className="text-[1.1rem] font-bold [overflow-wrap:anywhere]">{shop.shopName}</p>
 <p className="text-[1.6rem] font-bold leading-tight tracking-[-0.03em] tabular-nums">{formatTaka(owed)}<span className="ml-1.5 text-sm font-normal tracking-normal text-vault-muted">still owed</span></p>
 <p className="mt-1 text-[0.92rem] text-vault-muted">{shop.number}{shop.dueDate ? ` · due ${formatDateBD(shop.dueDate)}` : ""}</p>
 {/* v0.15.1, Batch 4, audit J-P1-07: how the permission was granted is
     read before the start, not after. */}
 {(shop.permission || shop.disputed) && (
 <p className="mt-1 text-sm leading-relaxed text-vault-muted">
 Consent — {shop.consentLabel}
 </p>
 )}
 {shop.disputed && (
 <p className="mt-3 rounded-lg border border-[#f0c1ba] bg-[#fdf1ef] px-4 py-3 text-sm text-[#7c1f15]">
 Dispute open — the Gate blocks this call.
 </p>
 )}
 {!shop.permission && !shop.disputed && (
 // A sample grant outside its scope needs the gate's own reason: the
 // hint would mislabel it staff-only.
 <div className="mt-3"><NoPermission shop={shop} reason={shop.consentReason && shop.consentLabel.startsWith("Practice only") ? shop.consentReason : undefined} /></div>
 )}</>}
 <details className="group mt-3 border-t border-hairline pt-1" open={!shop || undefined}>
 <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between text-[0.95rem] font-semibold text-vault-gold [&::-webkit-details-marker]:hidden">Choose another bill<span aria-hidden="true" className="transition-transform group-open:rotate-90">›</span></summary>
 <div className="grid gap-3 pb-1">
 {!companion && <label className="block text-sm font-medium">Find a shop or bill
 <input type="search" className={inputCls + " mt-1"} value={find} disabled={live || !!busy} onChange={(e) => setFind(e.target.value)} />
 </label>}
 <label className="block min-w-0 text-sm font-medium">
 {companion?"Review this invoice":<>Shop for the practice conversation</>}
 <select disabled={live || !!busy || companion}
 className={inputCls + " mt-1"}
 value={invoiceId}
 onChange={(e) => { setInvoiceId(Number(e.target.value)); setTurns([]); setLive(false); setNote(null); setOutcome(null); setHeardList([]); }}
 >
 {list.map((s) => (
 <option key={s.invoiceId} value={s.invoiceId}>
 {s.shopName} — {s.number} — {formatTaka(s.remaining ?? s.amount)} still owed{s.dueDate ? ` · due ${formatDateBD(s.dueDate)}` : ""}{s.disputed ? " · disputed" : ""}
 </option>
 ))}
 </select>
 </label>
 <p aria-live="polite" className="text-xs text-vault-muted">{live ? "End this conversation to change the bill." : pickNote(list.length, found, find)}</p>
 </div>
 </details>
 </div>

 <div aria-live="polite" className="px-1">
 <h3 className="text-[1.02rem] font-bold">What DueMate understood</h3>
 {action.type === "PROMISE" ? <div className={`mt-2 border-[#5b86d0] ${fact}`}>
 <p className="font-semibold text-[#24466b]">{action.amount && action.amount > 0 ? formatTaka(action.amount) : formatTaka(owed)} on {formatDateBD(action.date)}</p>
 <p className="text-sm text-vault-muted">{practice ? "Practice agreement — not saved. On a real follow-up this becomes a proposal the retailer confirms themselves." : "Not saved yet."} A promise is not a payment.</p></div>
 : heardList.length > 0 ? <ul className="mt-2 grid gap-2">{heardList.map((h) => <li key={h} className={`border-[#d9604f] font-semibold text-[#8e2318] ${fact}`}>{h[0].toUpperCase() + h.slice(1)}</li>)}</ul>
 : <p className="mt-1 text-[0.95rem] text-vault-muted">{live ? "Nothing agreed yet." : "A date, a problem or a wish to stop shows here."}</p>}
 </div>
 {ai}
 </div>
 </section>
 );
}
