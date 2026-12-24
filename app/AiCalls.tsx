"use client";
// AI calls on screen: schedule and watch one (follow-up page), and act on the
// result (follow-up page and Today). The server decides everything; this only
// shows it. Hidden unless the feature is set up (lib/ai-call/calls.ts).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { csrfHeaders } from "@/lib/csrf-client";
import { addDaysISO } from "@/lib/date-input";
import { formatDateBD } from "@/lib/dates";
import { formatTaka, parseTakaInput } from "@/lib/format";
import { banglaName } from "@/lib/ai-call/names.mjs";
import type { ContactWindow } from "@/lib/contact-window";
import { ghostBtn, goldBtn, inputCls } from "@/lib/ui";
import { callTitle, isLive, PROTECTIVE, STATUS_LABEL, type AiCallView, type StationState } from "@/lib/ai-call/labels";
import { Card, Chip, Disclosure, Notice, type Tone } from "./dashboard/kit";
import DateInput from "./DateInput";
import { BothSides } from "./BothSides";

const btn = " min-h-11", hint = "mt-1 block text-xs font-normal text-vault-muted";
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });
async function post(url: string, body: object): Promise<{ ok: boolean; error?: string; [k: string]: unknown }> {
  try {
    const r = await fetch(url, { method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const b = await r.json().catch(() => ({}));
    return { ...b, ok: r.ok, error: r.ok ? undefined : b.error || "Not saved. Refresh the page and check." };
  } catch { return { ok: false, error: "No answer from the server. Press again: the same request is never carried out twice." }; }
}

/** Fresh state every two seconds while a call is waiting or in progress. Every
 *  half minute, and on returning to the tab, otherwise: a call started
 *  elsewhere also appears. `whole`: also refresh the page around it then. */
function useCalls(first: AiCallView[], firstStation: StationState, query: string, whole = false) {
  const [calls, setCalls] = useState(first), [station, setStation] = useState(firstStation), [stale, setStale] = useState(false);
  const router = useRouter(), live = calls.some((c) => isLive(c.status));
  useEffect(() => { setCalls(first); }, [first]);
  useEffect(() => {
    let on = true, missed = 0;
    const poll = async () => {
      if (document.hidden) return;
      try {
        const r = await fetch("/api/ai-calls" + query, { cache: "no-store" }); if (!r.ok) throw new Error();
        const b = await r.json(); if (!on) return;
        setCalls(b.calls); setStation(b.station); setStale(false); missed = 0;
        const now = b.calls.some((c: AiCallView) => isLive(c.status));
        if (now !== live && (live || whole)) router.refresh();
      } catch { if (on && ++missed > 1) setStale(true); }
    };
    const t = setInterval(poll, live ? 2000 : 30000); document.addEventListener("visibilitychange", poll);
    return () => { on = false; clearInterval(t); document.removeEventListener("visibilitychange", poll); };
  }, [live, query, router, whole]);
  return { calls, station, stale };
}

function Conversation({ c, open }: { c: AiCallView; open?: boolean }) {
  if (!c.lines.length) return null;
  return (
    <Disclosure summary="What was said" open={open} className="mt-3">
      <ol className="grid gap-2 text-sm" lang="bn">
        {c.lines.map((l, k) => (
          <li key={k} className={l.who === "ai" ? "text-vault-muted" : "rounded-md bg-[#f1f5fa] px-2 py-1"}>
            <b lang="en" className="mr-2 text-xs">{l.who === "ai" ? "AI" : "Retailer"}</b>{l.silent ? <i lang="en">nothing heard</i> : l.text}
          </li>
        ))}
      </ol>
      <p className="mt-2 text-xs text-vault-muted">Written by speech recognition, so words can be wrong. No sound is kept, and this text is erased after 90 days.</p>
    </Disclosure>
  );
}

const WAITS: Record<StationState, string | null> = { ready: null, off: "The calling computer is not running.", phone: "The test phone is not connected. Open Linphone on it.", caller: "The calling computer is not ready. Look at its window." };
const Stale = () => <p role="status" className="mb-2 text-xs text-[#7a5500]">Connection lost. Showing the last known state.</p>;
const STEPS = ["scheduled", "calling", "ringing", "connected"];
function Live({ c, station, showShop, owner }: { c: AiCallView; station: StationState; showShop?: boolean; owner: boolean }) {
  const [error, setError] = useState(""), [asked, setAsked] = useState(false);
  const at = STEPS.indexOf(c.status), cancelling = asked || c.cancelling;
  return (
    <div className="text-sm">
      {showShop && <p className="font-semibold"><a href={`/dashboard/follow-up/${c.invoiceId}`} className="hover:text-vault-goldsoft">{c.shop}</a> <span className="font-normal text-vault-muted">· {c.number}</span></p>}
      <ol className="mt-2 grid grid-cols-4 gap-2 text-xs" aria-hidden="true">
        {STEPS.map((s, i) => <li key={s} className={`border-t-2 pt-1.5 ${i <= at ? "border-vault-gold font-semibold" : "border-hairline text-vault-muted"}`}>{STATUS_LABEL[s]}</li>)}
      </ol>
      <p role="status" className="mt-2">{cancelling ? "Hanging up…" : c.status === "scheduled" ? `Scheduled for ${when(c.scheduledFor)}.` : c.status === "connected" ? "Connected. The AI is speaking with them now." : `${STATUS_LABEL[c.status]}…`}{c.status !== "scheduled" && !cancelling && " Do not call them yourself now."}</p>
      {c.status === "scheduled" && WAITS[station] && <div className="mt-2"><Notice>{WAITS[station]} The call starts when it is ready. After 15 minutes of waiting, no call is made.</Notice></div>}
      {c.lines.length > 0 && <Conversation c={c} open />}
      {error && <p role="alert" className="mt-2 text-[#7c1f15]">{error}</p>}
      {(owner || c.cash === null) && <button type="button" disabled={cancelling} className={ghostBtn + btn + " mt-3"} onClick={async () => { setAsked(true); setError(""); const r = await post(`/api/ai-calls/${c.id}`, { decision: "cancel" }); if (!r.ok) { setAsked(false); setError(r.error!); } }}>
        {c.status === "scheduled" ? "Cancel this call" : "Hang up"}</button>}
    </div>
  );
}

type Need = "amount" | "date" | null;
interface Next { text: ReactNode; button: string | null; need?: Need; dateLabel?: string; done: ReactNode; link?: { href: string; text: string }; tone: Tone; dismiss?: boolean; /** Only the one button: there is nothing to dismiss. */ single?: boolean }
const link = (href: string, text: string) => <a href={href} className="font-semibold text-vault-gold hover:text-vault-goldsoft">{text} →</a>;
/** What a dispute is about: the kind, their words, an amount they said. */
const about = (c: AiCallView) => <>{c.problem && <b>{c.problem}. </b>}They said: <q lang="bn">{c.words}</q>{c.amount !== null && <> Amount they mentioned: {formatTaka(c.amount)}.</>}</>;
/** After asking about a cash entry. Whatever they said, only the owner decides
 *  the cash, on Payments. */
function cashStep(c: AiCallView): Next | null {
  const page = `/dashboard/follow-up/${c.invoiceId}`, how = "Their words on the call, not a confirmation.";
  if (["human_requested", "contact_declined", "wrong_person"].includes(c.outcome ?? "") || c.status === "unreachable" || (c.outcome === "dispute" && !c.cashWrong)) return null;
  if (c.outcome === "payment_reported") return { tone: "info", single: true, text: <><BothSides className="max-w-xl" wrote={c.cash!} said={c.said} how={how} /><span className="mt-2 block">{c.decided === "rejected" ? "You rejected this cash, but the shop says it gave it. Ask whoever wrote it down." : "Count the cash yourself, then confirm it."}</span></>,
    button: "Got it", ...(c.decided ? { done: "Done." } : { done: link("/dashboard/settlement#verify", "Confirm the cash"), link: { href: "/dashboard/settlement#verify", text: "Go to this cash" } }) };
  // The bill was settled or paused while they were speaking: no dispute can be opened on it.
  if (c.outcome === "dispute" && !c.applied && !c.billOpen) return { tone: "stop", text: <><BothSides className="max-w-xl" wrote={c.cash!} said={c.said} how={how} /><span className="mt-2 block">They said: <q lang="bn">{c.words}</q> {c.decided === "confirmed" ? "You had already confirmed this cash and the bill is closed, so no dispute was opened. Check the money again with whoever brought it." : "This bill was already paused, so no new dispute was opened."}</span></>,
    button: "Got it", done: "Done.", link: { href: "/dashboard/settlement", text: "See payments" } };
  if (c.outcome === "dispute") return { tone: "stop", text: <><BothSides className="max-w-xl" wrote={c.cash!} said={c.said} how={how} /><span className="mt-2 block">They said: <q lang="bn">{c.words}</q>{c.applied && " The whole bill is paused until you decide."}</span></>,
    button: c.applied ? "Got it" : "Open dispute", done: "Done.", link: c.applied ? { href: "/dashboard/disputes", text: "Review the dispute" } : undefined };
  const why = c.outcome === "callback_requested" ? "They asked for a call at another time." : c.outcome === "no_response" ? "Someone answered but nothing was heard." : c.outcome === "hung_up" ? "They hung up before the answer was clear."
    : c.outcome === "unclear" ? "The AI could not understand a clear answer." : c.note || "Nobody was reached.";
  return { tone: "muted", single: true, text: <>{why} The {formatTaka(c.cash!)} is still not checked with the shop.</>, button: "Got it", done: link(page + "#ai-call", "Ask again later") };
}
/** One result, one obvious next step. */
function nextStep(c: AiCallView): Next {
  const cash = c.cash === null ? null : cashStep(c);
  if (cash) return cash;
  const page = `/dashboard/follow-up/${c.invoiceId}`;
  const again = (text: string): Next => ({ text, button: "Save", need: "date", dateLabel: "Try again on", done: "Saved. It comes back on that day.", tone: "muted" });
  if (c.status === "cancelled" && !c.outcome) return again(`${c.note || "The call was cut off."} Nothing was recorded.`);
  if (c.status === "failed" && !c.outcome) return again(c.note || "The call broke off. Nothing was recorded.");
  if (c.status === "unreachable") return { tone: "warn", dismiss: true, text: "The test phone did not ring. Check that Linphone is open and connected, then call again.", button: "Call again", done: link(page + "#ai-call", "Schedule the call again") };
  switch (c.outcome) {
    case "proposal": return { tone: "info", text: <>They offered <b>{formatTaka(c.amount ?? 0)}</b> on <b>{formatDateBD(c.date ?? "")}</b>, and said yes when the AI read it back.{c.changed && " The balance has changed since this call, so these terms can no longer be approved."}</>,
      button: c.changed ? null : "Approve proposal", done: <>Approved. It is not a commitment until the retailer confirms it on their own link. {link(page, "Send the bill link")}</> };
    case "payment_reported": return { tone: "warn", need: c.amount ? null : "amount", text: <>They say they already paid{c.amount ? <> <b>{formatTaka(c.amount)}</b></> : ", but the amount was not clear"}. Nothing is counted until the owner verifies it.{c.changed && " The balance has changed since this call. Check whether that was this payment."}</>,
      button: c.changed ? null : "Record as reported", done: <>Recorded as a report. {link("/dashboard/settlement#verify", "Verify payment")}</> };
    case "dispute": return { tone: "stop", text: c.applied ? <>The whole bill is paused. {about(c)}</> : about(c), button: c.applied ? "Got it" : "Open dispute", done: "Done.", link: c.applied ? { href: "/dashboard/disputes", text: "Review the dispute" } : undefined };
    case "human_requested": return { tone: "stop", text: c.applied ? "Collection on this bill is paused until a person has spoken with them." : "They want to speak with a person.", button: c.applied ? "Got it" : "Pause this bill", done: "Done.", link: c.applied ? { href: "/dashboard/disputes", text: "See the case" } : undefined };
    case "contact_declined": return { tone: "stop", text: c.applied ? "They asked not to be called. This retailer will not be contacted again unless they allow it." : "They asked not to be called.", button: c.applied ? "Got it" : "Stop contact", done: "Done." };
    case "callback_requested": return { tone: "warn", text: "They asked for a call at another time.", button: "Set callback", need: "date", dateLabel: "Call back on", done: "Callback set. It comes back on that day." };
    case "wrong_person": return { tone: "muted", text: "The person who answered does not handle this account.", button: "Record it", done: <>Recorded. {link(`/dashboard/shops/${c.shopId}#contact`, "Check the phone number")}</> };
    case "unclear": return again("The AI could not understand a clear amount and day, so nothing was agreed.");
    case "no_response": return again("Someone answered but nothing was heard.");
    case "hung_up": return again("They hung up before anything was agreed.");
    default: return again("Nobody was reached. This does not count against the weekly limit.");
  }
}

function Result({ c, today, showShop, onDone, owner }: { c: AiCallView; today: string; showShop?: boolean; onDone?: () => void; owner: boolean }) {
  const n = nextStep(c), router = useRouter();
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [done, setDone] = useState<ReactNode>(null);
  const [date, setDate] = useState(addDaysISO(today, 1)), [amount, setAmount] = useState("");
  const title = callTitle(c);
  const act = async (decision: "apply" | "dismiss") => {
    const taka = n.need === "amount" ? parseTakaInput(amount) : null;
    if (decision === "apply" && n.need === "amount" && !taka) { setError("Enter the amount they say they paid."); return; }
    setBusy(true); setError("");
    const r = await post(`/api/ai-calls/${c.id}`, { decision, ...(n.need === "date" && { date }), ...(taka && { amount: taka }) });
    setBusy(false);
    if (!r.ok) { setError(r.error!); return; }
    setDone(decision === "dismiss" && !n.dismiss ? "Dismissed. Nothing was recorded." : n.done);
    if (onDone) onDone(); else router.refresh();
  };
  return (
    <article aria-label={`AI call: ${title}, ${c.shop}`} className="text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {showShop && <a href={`/dashboard/follow-up/${c.invoiceId}`} className="font-semibold hover:text-vault-goldsoft">{c.shop}</a>}
        <Chip tone={done ? "ok" : n.tone}>{done ? "Done" : title}</Chip>
        <span className="text-xs text-vault-muted">{showShop && `${c.number} · `}{when(c.scheduledFor)}{c.seconds !== null && ` · ${c.seconds} s`}</span>
      </div>
      {done ? <p role="status" className="mt-2 text-[#1d5b2c]">{done}</p> : (
        <>
          <div className="mt-2 max-w-2xl break-words">{n.text}</div>
          {n.need === "date" && <label className="mt-3 block max-w-60 font-medium">{n.dateLabel}<DateInput value={date} onChange={setDate} min={today} max={addDaysISO(today, 90)} ariaLabel={n.dateLabel!} className={inputCls + btn + " mt-1"} /></label>}
          {n.need === "amount" && <label className="mt-3 block max-w-60 font-medium">Amount they say they paid (৳)<input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls + btn + " mt-1"} /></label>}
          {error && <p role="alert" className="mt-2 text-[#7c1f15]">{error}</p>}
          {c.cash !== null && !owner ? <p className="mt-2 text-vault-muted">The owner decides this.</p> : <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            {n.link && <a href={n.link.href} className={goldBtn + btn}>{n.link.text}</a>}
            {n.button && <button type="button" disabled={busy} onClick={() => act(n.dismiss ? "dismiss" : "apply")} className={(n.link ? ghostBtn : goldBtn) + btn}>{busy ? "Saving…" : n.button}</button>}
            {!n.dismiss && !n.single && !(PROTECTIVE as readonly string[]).includes(c.outcome ?? "") && <button type="button" disabled={busy} onClick={() => act("dismiss")} className="min-h-11 text-sm font-semibold text-vault-muted hover:text-vault-ink">Dismiss</button>}
          </div>}
          <Conversation c={c} />
        </>
      )}
    </article>
  );
}

/** The next hours worth offering: 11 am and 5 pm inside the contact hours. The
 *  server checks the chosen time again, now and just before dialling. */
function nextTimes(today: string, hours?: ContactWindow) {
  const [open, close] = hours ? [hours.openMin, hours.closeMin] : [540, 1200], soon = Date.now() + 15 * 60_000;
  const allowed = (m: number) => open === close || (open < close ? m >= open && m < close : m >= open || m < close);
  return [0, 1, 2].flatMap((d) => [["11:00", "11 am", 660], ["17:00", "5 pm", 1020]].map(([time, say, min]) => ({ date: addDaysISO(today, d), time: String(time), min: Number(min),
    label: `${d === 0 ? "Today" : d === 1 ? "Tomorrow" : new Date(addDaysISO(today, d) + "T00:00:00Z").toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "long" })} ${say}` })))
    .filter((t) => allowed(t.min) && Date.parse(`${t.date}T${t.time}:00+06:00`) > soon).slice(0, 4);
}
const allCalls = <a href="/dashboard/calls?kind=ai" className="inline-flex min-h-11 items-center font-semibold text-vault-gold hover:text-vault-goldsoft">All calls →</a>;

/** Follow-up page. `blocked`: why no AI call can be made on this bill. */
export function AiCallPanel({ invoiceId, first, station: s0, names, blocked, explained = false, notNow, today, hours, cash = null, owner = true }: {
  invoiceId: number; first: AiCallView[]; station: StationState; names: { distributor: string; shop: string }; blocked: string | null; explained?: boolean; notNow: string | null; today: string; hours?: ContactWindow;
  /** Cash on this bill waiting for the owner: the call asks about it. */
  cash?: { id: number; amount: number; day: string; by: string } | null; owner?: boolean;
}) {
  const { calls, station, stale } = useCalls(first, s0, `?invoiceId=${invoiceId}`), router = useRouter();
  const [open, setOpen] = useState(false), [later, setLater] = useState(!!notNow), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [date, setDate] = useState(notNow ? addDaysISO(today, 1) : today), [time, setTime] = useState("11:00"), [who, setWho] = useState(names);
  const key = useRef("");
  const last = calls[0], live = last && isLive(last.status), review = last?.review === "open";
  if (!last && blocked && explained) return null; // the restriction box beside it already says why
  const edit = (f: () => void) => { key.current = ""; setError(""); f(); };
  async function save(e: React.FormEvent) {
    e.preventDefault(); if (busy) return;
    key.current ||= crypto.randomUUID(); setBusy(true); setError("");
    const r = await post("/api/ai-calls", { invoiceId, key: key.current, at: later ? `${date}T${time}:00+06:00` : null, distributorSpoken: who.distributor, shopSpoken: who.shop, ...(cash && { paymentId: cash.id }) });
    setBusy(false);
    if (!r.ok) { setError(r.error!); return; }
    key.current = ""; setOpen(false); router.refresh();
  }
  return (
    <Card id="ai-call" title="AI call" className="mb-4" chip={<Chip tone="info">Test phone only</Chip>} actions={allCalls}>
      {stale && <Stale />}
      {live ? <Live c={last} station={station} owner={owner} /> : review ? <Result key={last.id} c={last} today={today} owner={owner} /> : (
        <div className="text-sm">
          {last && <p className="mb-3 text-vault-muted">Last AI call, {when(last.scheduledFor)}: {callTitle(last).toLowerCase()}{last.review === "dismissed" ? " (dismissed)" : ""}.{last.status === "cancelled" && last.note ? ` ${last.note}` : ""}</p>}
          {blocked ? <p>No AI call now. {blocked}</p> : !open ? (
            <>
              {cash ? <p className="max-w-2xl"><b>{cash.by}</b> wrote down <b>{formatTaka(cash.amount)}</b> in cash on {formatDateBD(cash.day)}. <span className="text-vault-muted">The AI can ask the shop, in Bangla, whether that is right. It asks for no money, and you still confirm the cash yourself.</span></p>
                : <p className="max-w-2xl text-vault-muted">An AI assistant calls in Bangla, says it is an AI, and asks how much they can pay and when. You approve the result.</p>}
              <button type="button" className={goldBtn + btn + " mt-3"} onClick={() => edit(() => { setLater(!!notNow); setDate(notNow ? addDaysISO(today, 1) : today); setOpen(true); })}>{cash ? "Ask the shop about this cash" : "Schedule AI call"}</button>
            </>
          ) : (
            <form onSubmit={save} className="grid gap-4">
              {cash && <p>The AI will ask: did you give <b>{formatTaka(cash.amount)}</b> in cash? <span className="text-vault-muted">Written down by {cash.by}, {formatDateBD(cash.day)}.</span></p>}
              <fieldset>
                <legend className="font-medium">When</legend>
                <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
                  <label className="inline-flex min-h-11 items-center gap-2"><input type="radio" name="when" className="accent-vault-gold" disabled={!!notNow} checked={!later} onChange={() => edit(() => setLater(false))} />Now</label>
                  <label className="inline-flex min-h-11 items-center gap-2"><input type="radio" name="when" className="accent-vault-gold" checked={later} onChange={() => edit(() => setLater(true))} />Later</label>
                </div>
                {notNow && <p className={hint}>Not now. {notNow}</p>}
                <div role="group" aria-label="Quick times" className="mt-2 flex flex-wrap gap-2">
                  {nextTimes(today, hours).map((t) => { const on = later && date === t.date && time === t.time; return <button key={t.label} type="button" aria-pressed={on} onClick={() => edit(() => { setLater(true); setDate(t.date); setTime(t.time); })}
                    className={`min-h-11 rounded-full border px-4 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold ${on ? "border-vault-gold bg-accent-soft text-vault-gold" : "border-hairline hover:border-vault-gold"}`}>{t.label}</button>; })}
                </div>
                {later && <div className="mt-3 grid max-w-md gap-3 sm:grid-cols-2">
                  <label className="font-medium">Day<DateInput value={date} onChange={(v) => edit(() => setDate(v))} min={today} max={addDaysISO(today, 6)} ariaLabel="Day of the call" className={inputCls + btn + " mt-1"} /></label>
                  <label className="font-medium">Time<input type="time" required value={time} onChange={(e) => edit(() => setTime(e.target.value))} className={inputCls + btn + " mt-1"} /></label>
                </div>}
              </fieldset>
              <div className="grid gap-3 sm:grid-cols-2">
                {([["distributor", "Your business name"], ["shop", "Shop name"]] as const).map(([k, label]) =>
                  <label key={k} className="font-medium">{label}<input required maxLength={60} value={who[k]} onChange={(e) => edit(() => setWho({ ...who, [k]: e.target.value }))} className={inputCls + btn + " mt-1"} />
                    {/[A-Za-z0-9]/.test(who[k]) && <span className="mt-1 block text-sm font-normal text-vault-muted">The AI will say: <b lang="bn" className="font-semibold text-vault-ink">{banglaName(who[k]) || "nothing yet"}</b></span>}</label>)}
              </div>
              <p className="text-xs text-vault-muted">English or Bangla both work. Change a name if it sounds wrong. It rings the test phone connected to the calling computer, never the retailer&apos;s own number. Google Chrome turns the speech into text.</p>
              {WAITS[station] && <Notice>{WAITS[station]} It must be ready before the call is due.</Notice>}
              {error && <p role="alert" className="text-[#7c1f15]">{error}</p>}
              <div className="flex flex-wrap gap-3">
                <button type="submit" disabled={busy} className={goldBtn + btn}>{busy ? "Saving…" : later ? "Schedule AI call" : "Call now"}</button>
                <button type="button" className={ghostBtn + btn} onClick={() => setOpen(false)}>Close</button>
              </div>
            </form>
          )}
        </div>
      )}
    </Card>
  );
}

/** A planned call that never happened, so it does not vanish in silence. */
const NotPlaced = ({ c }: { c: AiCallView }) => (
  <p className="text-sm"><a href={`/dashboard/follow-up/${c.invoiceId}#ai-call`} className="font-semibold hover:text-vault-goldsoft">{c.shop}</a> <span className="text-vault-muted">· {c.number} · {when(c.scheduledFor)}</span><br />This AI call did not take place. {c.note}</p>
);

/** Today: results waiting for a person, and calls in progress. */
export function AiCallsToday({ first, station: s0, today, owner = true }: { first: AiCallView[]; station: StationState; today: string; owner?: boolean }) {
  const { calls, station, stale } = useCalls(first, s0, "", true);
  // A handled result stays until the page is opened again: it holds the next link.
  const [handled, setHandled] = useState<AiCallView[]>([]), isHandled = (c: AiCallView) => handled.some((h) => h.id === c.id);
  const all = [...handled, ...calls.filter((c) => !isHandled(c))].sort((a, b) => a.id - b.id);
  if (!all.length) return null;
  const waiting = all.filter((c) => c.review === "open" && !isHandled(c)).length;
  return (
    <Card id="ai-calls" title="AI calls" className="mt-5" chip={waiting ? <Chip tone="warn">{waiting} to review</Chip> : undefined} actions={allCalls}>
      {stale && <Stale />}
      <ul className="-my-3 divide-y divide-hairline">
        {all.map((c) => <li key={c.id} className="py-4">{c.review === "open" ? <Result c={c} today={today} owner={owner} showShop onDone={() => setHandled((h) => [...h, c])} /> : isLive(c.status) ? <Live c={c} station={station} owner={owner} showShop /> : <NotPlaced c={c} />}</li>)}
      </ul>
    </Card>
  );
}
