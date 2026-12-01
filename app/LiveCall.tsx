"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { CallShop } from "./CallPanel";

interface Turn { role: "assistant" | "user"; content: string }
type Action =
  | { type: "NONE" }
  | { type: "PROMISE"; date: string; amount?: number }
  | { type: "DISPUTE"; detail?: string };

const inputCls =
  "w-full min-w-0 rounded-lg bg-white/5 border border-white/15 px-3 py-2 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-gold";
const goldBtn =
  "rounded-lg bg-gold px-5 py-2.5 text-sm font-bold text-[#231600] transition-colors hover:bg-gold-soft disabled:opacity-50";
const fmt = (n: number) => "৳" + n.toLocaleString("en-IN");

export default function LiveCall({ shops }: { shops: CallShop[] }) {
  const router = useRouter();
  const [shopId, setShopId] = useState(shops[0]?.shopId ?? 0);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [live, setLive] = useState(false);
  const [busy, setBusy] = useState("");
  const [recording, setRecording] = useState(false);
  const [action, setAction] = useState<Action>({ type: "NONE" });
  const [note, setNote] = useState<string | null>(null);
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
      if (!res.ok) return;
      const url = URL.createObjectURL(await res.blob());
      const audio = new Audio(url);
      await audio.play().catch(() => {});
    } catch { /* voice is a bonus; the text is already on screen */ }
  }

  async function respond(history: Turn[]) {
    if (!shop) return;
    setBusy("thinking");
    const res = await fetch("/api/call/respond", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId: shop.invoiceId, history }),
    });
    const data = await res.json();
    setBusy("");
    if (!res.ok) {
      setNote(data.error ?? "The AI line is unavailable.");
      return;
    }
    const next = [...history, { role: "assistant" as const, content: data.reply }];
    setTurns(next);
    setAction(data.action ?? { type: "NONE" });
    speak(data.reply);
  }

  async function start() {
    setTurns([]);
    setAction({ type: "NONE" });
    setNote(null);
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
          setNote(data.error ?? "Could not hear that — try again.");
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
      setNote("Microphone access is needed for the demo call.");
    }
  }

  async function lockPromise() {
    if (!shop || action.type !== "PROMISE") return;
    // A partial amount the retailer offered is locked as-is; the rest stays
    // outstanding. No amount in the marker means the full invoice amount.
    const amount = action.amount && action.amount > 0 ? Math.min(action.amount, shop.amount) : shop.amount;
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
    <div className="rounded-3xl border border-gold/40 bg-navy-900/70 p-5 text-left shadow-[0_30px_60px_-30px_rgba(0,0,0,0.8)] backdrop-blur-md sm:p-6">
      <div className="flex items-center justify-between">
        <span className="font-mono text-[11px] uppercase tracking-[0.25em] text-gold">Demo voice call</span>
        <span className="rounded-full bg-red-400/15 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-red-300">
          Real AI · speaks Bangla
        </span>
      </div>
      <p className="mt-3 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
        Demo — browser only, not a phone call. You play the retailer here;
        the AI is real, the call is not a phone call.
      </p>

      <select
        className={inputCls + " mt-4"}
        value={shopId}
        onChange={(e) => { setShopId(Number(e.target.value)); setTurns([]); setLive(false); setNote(null); }}
      >
        {shops.map((s) => (
          <option key={s.shopId} value={s.shopId} className="text-black">
            {s.shopName} — {s.number} — {fmt(s.amount)}
          </option>
        ))}
      </select>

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
        <button onClick={start} disabled={blocked || busy !== ""} className={`${goldBtn} mt-4 w-full`}>
          {busy ? "Connecting…" : "📞 Start the demo call — talk to the AI"}
        </button>
      ) : (
        <>
          <div className="mt-4 max-h-80 space-y-3 overflow-y-auto pr-1">
            {turns.map((t, i) => (
              <div key={i} className={t.role === "assistant" ? "pr-8" : "pl-8 text-right"}>
                <p className={`inline-block rounded-2xl px-4 py-2.5 text-[15px] leading-relaxed ${
                  t.role === "assistant" ? "bg-gold/15 text-left" : "bg-white/8 text-left"
                }`}>
                  {t.content}
                </p>
              </div>
            ))}
            {busy && <p className="text-sm text-white/50">{busy === "hearing" ? "Listening…" : "Thinking…"}</p>}
          </div>

          <button
            onClick={toggleMic}
            disabled={busy !== ""}
            className={`mt-4 w-full rounded-lg px-5 py-3 text-sm font-bold transition-colors disabled:opacity-50 ${
              recording ? "bg-red-400 text-[#2b0603]" : "bg-gold text-[#231600] hover:bg-gold-soft"
            }`}
          >
            {recording ? "● Recording — tap to send" : "🎤 Tap and speak (Bangla or English)"}
          </button>

          {action.type === "PROMISE" && (
            <button onClick={lockPromise} className="mt-3 w-full rounded-lg bg-emerald-400 px-5 py-2.5 text-sm font-bold text-[#062b16]">
              {action.amount && action.amount > 0 && action.amount < (shop?.amount ?? 0)
                ? `Lock a partial promise — ${fmt(action.amount)} on ${action.date} (${fmt((shop?.amount ?? 0) - action.amount)} still outstanding)`
                : `Lock the promise — ${fmt(shop?.amount ?? 0)} on ${action.date}`}
            </button>
          )}
          {action.type === "DISPUTE" && (
            <button onClick={raiseDispute} className="mt-3 w-full rounded-lg bg-red-400 px-5 py-2.5 text-sm font-bold text-[#2b0603]">
              Raise the dispute — hand to a person
            </button>
          )}
          <button
            onClick={() => { setLive(false); setTurns([]); setAction({ type: "NONE" }); }}
            className="mt-3 w-full rounded-lg border border-white/20 px-5 py-2 text-sm font-semibold text-white/70"
          >
            End call
          </button>
        </>
      )}
      {note && <p className="mt-3 text-sm leading-relaxed text-white/75">{note}</p>}
      <p className="mt-3 text-xs text-white/40">
        You are the retailer here — answer the AI, agree a day, watch it offer to lock the promise.
      </p>
    </div>
  );
}
