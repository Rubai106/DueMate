"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { csrfHeaders } from "@/lib/csrf-client";
import { formatTaka, parseTakaInput } from "@/lib/format";
import { inputCls, goldBtn, ghostBtn } from "@/lib/ui";
import DateInput from "./DateInput";
import { formatDateBD } from "@/lib/dates";
import { addDaysISO } from "@/lib/date-input";
import { MAX_PROMISE_DAYS_AHEAD } from "@/lib/rules";
import { copyText } from "../lib/clipboard.ts";
import { Icon, type IconName } from "./dashboard/icons";

// v0.25.0 — the one retailer follow-up workflow.
//
// Four separate actions, never merged:
//   1. Contact   — your own phone dials (tel:), or you visit. DueMate cannot
//                  see the call: whether it connected, how long, what was said.
//   2. Record    — afterwards, you record what actually happened.
//   3. Proposal  — terms the retailer suggested or agreed to become a
//                  proposal. Not a commitment.
//   4. Confirm   — the retailer confirms on their own bill link, or staff
//                  record the retailer's answer in person with the retailer
//                  present, typing the amount on this device. That second
//                  path is staff-attested: DueMate cannot verify who typed.

export interface CaseProps {
  shopId: number; shopName: string; phone: string | null; invoiceId: number; number: string; remaining: number; dueDate: string; dueLabel: string;
  version: number; canCall: boolean; canCollect: boolean; permissionMissing: boolean; withdrawn: boolean;
  /** v0.26.0: set when outside the workspace contact window — nothing we start may reach the retailer. */
  outsideHours?: string | null;
  distributorName: string; staffName: string; today: string;
  openProposal: { id: number; amount: number; date: string } | null;
}
type Mode = "call" | "inbound" | "visit";

const DISPUTE_TYPES: [string, string][] = [
  ["WRONG_AMOUNT", "Wrong amount on the bill"], ["DAMAGED_OR_MISSING", "Goods missing or damaged"], ["DELIVERY", "Delivery problem"],
  ["DUPLICATE_INVOICE", "Billed twice"], ["PAYMENT_ALLOCATION", "A payment was not credited"], ["MISSING_PAYMENT", "Says the bill is already paid"],
  ["RETURN", "Return or adjustment not applied"], ["OTHER", "Something else"],
];
const telHref = (p: string) => "tel:" + (/^01\d{9}$/.test(p) ? "+880" + p.slice(1) : p);
const STEPS = ["Contact", "Record", "Proposal", "Retailer answers"];
const panel = "rounded-2xl border border-hairline bg-surface";
const field = "block text-sm font-medium";
const hintCls = "mt-1 block text-xs font-normal text-vault-muted";

type Outcome = "no_answer" | "callback" | "wrong_person" | "spoke" | "dispute" | "payment" | "help" | "stop";

export default function FollowUpWorkflow({ c, mode: initialMode }: { c: CaseProps; mode: Mode }) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [dialled, setDialled] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | "">("");
  const [sub, setSub] = useState("");
  const [identity, setIdentity] = useState(false);
  const [date, setDate] = useState("");
  const [payBy, setPayBy] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<{ text: string; proposal?: { id: number; amount: number; date: string } } | null>(null);
  const key = useRef("");
  const router = useRouter();
  // router.refresh() is async (SettlementBlocks pattern): hold the
  // busy state until the refreshed bill brief lands, so "Last
  // follow-up" above never reads stale after a saved visit/call.
  const [refreshing, startRefresh] = useTransition();
  const refresh = () => startRefresh(() => router.refresh());

  const OUTCOMES: { k: Outcome; label: string; bn: string; hint?: string }[] = [
    { k: "no_answer", label: mode === "visit" ? "Retailer was not at the shop" : "No answer", bn: mode === "visit" ? "দোকানে পাওয়া যায়নি" : "ফোন ধরেনি" },
    { k: "callback", label: "They asked us to call or come back later", bn: "পরে ফোন করতে বা আসতে বলেছে" },
    { k: "wrong_person", label: "Could not speak with the right person", bn: "ঠিক লোকের সঙ্গে কথা হয়নি", hint: "Someone else answered, a wrong number, or you could not confirm who it was" },
    { k: "spoke", label: "Spoke with the retailer about the account", bn: "হিসাব নিয়ে কথা হয়েছে" },
    { k: "dispute", label: "They reported a problem with the bill", bn: "বিলে সমস্যা আছে বলেছে" },
    { k: "payment", label: "They say they have already paid", bn: "বলেছে টাকা দিয়ে দিয়েছে" },
    { k: "help", label: "They asked for help from a person", bn: "একজন মানুষের সাহায্য চেয়েছে" },
    { k: "stop", label: "They asked not to be contacted again", bn: "আর যোগাযোগ করতে মানা করেছে" },
  ];
  const allowed = OUTCOMES.filter((o) => c.canCollect || ["no_answer", "wrong_person", "stop"].includes(o.k))
    .filter((o) => !(mode === "inbound" && o.k === "no_answer"));
  const needsIdentity = outcome === "spoke" || outcome === "dispute" || outcome === "payment";
  const choose = (o: Outcome) => {
    setOutcome(o); setSub(""); setError(""); key.current = "";
    setDate(o === "no_answer" && mode !== "visit" ? addDaysISO(c.today, 1) : "");
  };

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !outcome) return;
    const f = new FormData(e.currentTarget);
    let result = "", id = needsIdentity ? (identity ? "verified" : "") : "not_verified";
    if (outcome === "no_answer") result = mode === "visit" ? "unavailable" : "missed";
    else if (outcome === "callback") { result = "callback"; id = "not_verified"; }
    else if (outcome === "wrong_person") { result = sub === "wrong_number" ? "unavailable" : sub === "not_sure" ? "identity_failed" : "unavailable"; id = sub === "wrong_number" ? "wrong_party" : "not_verified"; }
    else if (outcome === "spoke") result = ({ nothing: "discussed", proposed: "proposed", agreed: "accepted", not_now: "declined" } as Record<string, string>)[sub] ?? "";
    else if (outcome === "dispute") result = "dispute";
    else if (outcome === "payment") result = "payment_reported";
    else if (outcome === "help") result = "help";
    else if (outcome === "stop") result = "stop";
    if (!result) { setError("Choose what came of the conversation."); return; }
    if (needsIdentity && !identity) { setError("Confirm that you spoke with the owner or the person who handles their accounts — otherwise choose “Could not speak with the right person”."); return; }
    if (outcome === "spoke" && (sub === "proposed" || sub === "agreed")) {
      const proposalAmount = parseTakaInput(String(f.get("amount") ?? ""));
      const proposalDate = String(f.get("proposedDate") ?? "");
      if (!proposalAmount || proposalAmount <= 0) { setError("Enter the amount the retailer suggested — it must be more than ৳0."); return; }
      if (proposalAmount > c.remaining) { setError(`That amount is more than this bill still owes (${formatTaka(c.remaining)}). Enter ${formatTaka(c.remaining)} or less — a proposal cannot promise more than the balance.`); return; }
      if (!proposalDate) { setError("Choose the pay-by date the retailer suggested."); return; }
      if (proposalDate < c.today) { setError(`That pay-by date (${formatDateBD(proposalDate)}) is in the past. Choose today (${formatDateBD(c.today)}) or a later date.`); return; }
    }
    key.current ||= crypto.randomUUID();
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/follow-up", { method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ key: key.current, invoiceId: c.invoiceId, version: c.version, result, date: date || undefined,
          channel: mode === "visit" ? "visit" : mode === "inbound" && f.get("where") === "office" ? "in_person" : "phone",
          identity: id, initiatedBy: mode === "inbound" ? "retailer" : "us",
          amount: f.get("amount") ? parseTakaInput(String(f.get("amount"))) : undefined,
          proposedDate: f.get("proposedDate") || undefined, category: f.get("category") || undefined,
          detail: f.get("detail") || undefined, note: f.get("note") || undefined }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { setError(body.error || "Not saved. Refresh the page and check."); return; }
      const amount = parseTakaInput(String(f.get("amount") || 0)) || 0, pd = String(f.get("proposedDate") || "");
      setSaved({
        text: result === "stop" ? "Recorded. This retailer will not be contacted again unless they grant permission themselves."
          : result === "dispute" ? "Dispute opened. The whole bill is paused — even if only part of it is disputed, nothing on it may be asked for until a person decides."
          : result === "help" ? "Help request recorded. Collection on this bill is paused and the case is on the Disputes page."
          : result === "proposed" || result === "accepted" ? "Proposal recorded. It is not a commitment yet — the retailer answers on their own link, or staff record their answer in person with the retailer present."
          : result === "payment_reported" ? "Recorded as a report. Nothing is counted until the cash is recorded and the owner verifies it (Money → Payments)."
          : result === "missed" || result === "callback" ? `Recorded. Follow up again on ${formatDateBD(date)}.`
          : "Recorded. The balance is unchanged.",
        proposal: body.proposalId ? { id: Number(body.proposalId), amount, date: pd } : undefined,
      });
      refresh();
    } catch { setError("The result is unknown. Press save again — the same entry is never recorded twice."); }
    finally { setBusy(false); }
  }

  const proposal = saved?.proposal ?? c.openProposal;
  // The server refuses a date before today or too far ahead (lib/rules.ts
  // validatePromiseDate) for both the callback and the proposal date.
  const lastDay = addDaysISO(c.today, MAX_PROMISE_DAYS_AHEAD);
  const canVisit = !c.withdrawn && !c.outsideHours;
  const switchTo = (m: Mode) => { setMode(m); setOutcome(""); setSaved(null); setDialled(false); };
  const step = proposal && !outcome ? 4 : outcome === "spoke" && (sub === "proposed" || sub === "agreed") ? 3 : outcome || saved || dialled ? 2 : 1;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {/* v0.28.0: the four separate actions in one line; the current one is marked. */}
      <ol className="grid grid-cols-4 gap-2 text-xs" aria-label="Four separate actions">
        {STEPS.map((t, i) => (
          <li key={t} aria-current={step === i + 1 ? "step" : undefined}
            className={`border-t-2 pt-2 leading-snug ${step === i + 1 ? "border-vault-gold font-semibold text-vault-ink" : "border-hairline text-vault-muted"}`}>{i + 1}. {t}</li>
        ))}
      </ol>

      <div role="tablist" aria-label="How you are contacting the retailer" className="grid grid-cols-3 gap-2 sm:gap-3">
        {([["call", "phone", "Phone call", c.canCall && !!c.phone], ["visit", "shop", "Shop visit", canVisit], ["inbound", "users", "They contacted us", true]] as [Mode, IconName, string, boolean][]).map(([m, icon, label, can]) =>
          <button key={m} role="tab" type="button" aria-selected={mode === m} onClick={() => switchTo(m)}
            className={`flex min-h-[4.75rem] min-w-0 flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-2 text-center text-sm leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold focus-visible:ring-offset-2 sm:text-[0.95rem] ${mode === m ? "border-accent-deep bg-accent-deep font-semibold text-white" : `border-hairline bg-surface hover:border-vault-gold ${can ? "font-medium" : "text-vault-muted"}`}`}>
            <Icon name={icon} className={`h-5 w-5 ${mode === m ? "text-accent-sun" : can ? "text-vault-gold" : ""}`} />{label}{!can && <span className="text-[0.8rem] font-normal">Not now</span>}</button>)}
      </div>

      {mode === "call" && (c.canCall && c.phone ? (
        <section aria-label="Call" className={`${panel} p-4`}>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <a href={telHref(c.phone)} onClick={() => setDialled(true)}
              className="inline-flex min-h-12 items-center rounded-md bg-vault-gold px-5 text-base font-semibold text-white hover:bg-vault-goldsoft">Call retailer · {c.phone}</a>
            <a href="#record" className="inline-flex min-h-11 items-center text-sm font-semibold text-vault-gold md:hidden">Record the call ↓</a>
            <p className="max-w-md text-xs text-vault-muted">Opens your phone&apos;s dialler. DueMate cannot see whether the call connects or how it went.</p>
          </div>
          <Guide c={c} />
        </section>
      ) : (
        // v0.28.0: why calling is off is said once, in the restriction box;
        // this only offers what can still be recorded.
        <section aria-label="Call" className={`${panel} p-4 text-sm`}>
          <h2 className="text-[0.95rem] font-semibold">Calling is not available for this bill</h2>
          <p className="mt-1 text-vault-muted">You can still record what happened.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {canVisit && <div>
              <button type="button" className={goldBtn + " min-h-11 w-full"} onClick={() => { setMode("visit"); setOutcome(""); setSaved(null); }}>Shop visit — record it</button>
              <p className={hintCls}>After you have been to the shop.</p>
            </div>}
            <div>
              <button type="button" className={(canVisit ? ghostBtn : goldBtn) + " min-h-11 w-full"} onClick={() => { setMode("inbound"); setOutcome(""); setSaved(null); }}>They contacted us — record it</button>
              <p className={hintCls}>They phoned or came to the office. No call permission is needed for a conversation they started.</p>
            </div>
          </div>
        </section>
      ))}
      {mode === "call" && !c.canCall && dialled && <div className={`${panel} px-4 pb-4`}><Guide c={c} /></div>}
      {mode === "visit" && (
        <p className="max-w-3xl text-sm text-vault-muted">{c.withdrawn
          ? "This retailer asked not to be contacted. Do not visit to ask about money. If they come to you, use “They contacted us”."
          : c.outsideHours ? `${c.outsideHours} If the retailer comes to you, use “They contacted us”.`
          : "Record the visit after you have been to the shop. If the retailer agrees to terms, they can confirm on this device or on their own phone."}</p>
      )}
      {mode === "inbound" && (
        <p className="max-w-3xl text-sm text-vault-muted">Check who you are speaking with before discussing the bill. This is recorded on your word as staff, not independently verified, and the audit record says so.</p>
      )}

      {saved ? (
        <section aria-live="polite" className="rounded-xl border border-[#bcdcc4] bg-[#eef7f0] p-4 text-sm text-[#1d5b2c]">
          <p className="font-semibold">{saved.text}</p>
          <button type="button" className={ghostBtn + " mt-3 min-h-11"} onClick={() => { setSaved(null); setOutcome(""); }}>Record something else</button>
        </section>
      ) : null}
      {/* v0.28.0: an open proposal is the next step, so it comes before a new entry. */}
      {proposal && c.canCollect && <ProposalNext c={c} proposal={proposal} inPerson={mode === "visit" || mode === "inbound"} />}
      {!saved && !(mode === "call" && !c.canCall) && !(mode === "visit" && (c.withdrawn || c.outsideHours)) ? (
        <form id="record" onSubmit={save} className={`grid scroll-mt-4 gap-4 p-4 ${panel}`}>
          <fieldset>
            <legend className="text-[0.95rem] font-semibold">{mode === "call" ? "After the call: what happened?" : mode === "visit" ? "What happened on the visit?" : "What happened?"}</legend>
            {!c.canCollect && <p className="mt-1 text-xs text-vault-muted">Only outcomes that ask for nothing are available while this bill is disputed, on hold or waiting for verification.</p>}
            <div className="mt-3 grid gap-2 md:grid-cols-2">
              {allowed.map((o) => (
                <label key={o.k} className={`flex min-h-11 cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm focus-within:ring-2 focus-within:ring-vault-gold ${outcome === o.k ? "border-vault-gold bg-accent-soft/50 font-medium" : "border-hairline hover:border-vault-gold"}`}>
                  <input type="radio" name="outcome" className="mt-1 accent-vault-gold" checked={outcome === o.k} onChange={() => choose(o.k)} />
                  <span>{o.label}<span lang="bn" className="block text-sm font-normal text-vault-muted">{o.bn}</span>{o.hint && outcome === o.k && <span className="mt-0.5 block text-xs font-normal text-vault-muted">{o.hint}</span>}</span>
                </label>
              ))}
            </div>
          </fieldset>

          {mode === "inbound" && outcome && (
            <label className={field + " max-w-xs"}>Where?<select name="where" className={inputCls + " mt-1"}><option value="phone">They phoned us</option><option value="office">They came to the office</option></select></label>
          )}
          {needsIdentity && (
            <label className="flex items-start gap-2.5 text-sm">
              <input type="checkbox" className="mt-1 accent-vault-gold" checked={identity} onChange={(e) => setIdentity(e.target.checked)} />
              <span>I confirmed I was speaking with the <b>owner or the person who handles their accounts</b> before mentioning the bill.</span>
            </label>
          )}
          {outcome === "wrong_person" && (
            <label className={field + " max-w-md"}>What happened?<select required className={inputCls + " mt-1"} value={sub} onChange={(e) => setSub(e.target.value)}>
              <option value="">Choose</option><option value="someone_else">Someone else answered</option><option value="wrong_number">Wrong number</option>
              <option value="not_sure">Could not confirm who it was</option></select>
              <span className={hintCls}>Nothing about the bill should have been mentioned.</span></label>
          )}
          {outcome === "spoke" && (
            <label className={field + " max-w-md"}>What came of it?<select required className={inputCls + " mt-1"} value={sub} onChange={(e) => setSub(e.target.value)}>
              <option value="">Choose</option><option value="nothing">We talked — no amount or date was suggested</option>
              <option value="proposed">The retailer suggested an amount and a date</option>
              <option value="agreed">The retailer agreed to an amount and date we suggested</option>
              <option value="not_now">They did not want to discuss it now</option></select></label>
          )}
          {(outcome === "no_answer" && mode !== "visit") || outcome === "callback" || (outcome === "spoke" && sub === "not_now") ? (
            <label className={field + " max-w-[15rem]"}>{outcome === "callback" ? "When should we follow up?" : outcome === "no_answer" ? "Try again on" : "Follow up on (optional)"}
              <DateInput value={date} onChange={setDate} ariaLabel="Follow-up date" className={inputCls + " mt-1"} required={outcome !== "spoke"} min={c.today} max={lastDay} /></label>
          ) : null}
          {outcome === "spoke" && (sub === "proposed" || sub === "agreed") && (
            <div>
              <div className="flex flex-wrap items-start gap-4">
                <label className={field + " w-full sm:w-44"}>Amount (৳)<input className={inputCls + " mt-1"} name="amount" inputMode="numeric" pattern="[0-9০-৯,]+" required /></label>
                <label className={field + " w-full sm:w-60"}>Pay by<DateInput value={payBy} onChange={setPayBy} ariaLabel="Pay by" className={inputCls + " mt-1"} required min={c.today} max={lastDay} /><input type="hidden" className="hidden" name="proposedDate" value={payBy} /></label>
              </div>
              <p className="mt-2 max-w-2xl text-xs text-vault-muted">This becomes a <b>proposal</b>, not a commitment. DueMate checks the balance and the retailer&apos;s weekly limit now. The retailer answers on their own bill link{mode === "visit" ? ", or staff record their answer on this device with the retailer present" : ""}.</p>
            </div>
          )}
          {outcome === "dispute" && (
            <div className="grid gap-3">
              <label className={field + " max-w-md"}>What is the problem?<select className={inputCls + " mt-1"} name="category" required><option value="">Choose</option>
                {DISPUTE_TYPES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
              <label className={field}>Amount disputed (৳)<input className={inputCls + " mt-1 max-w-[11rem]"} name="amount" inputMode="numeric" pattern="[0-9০-৯,]*" />
                <span className={hintCls}>Leave empty for the whole bill. Even a part dispute pauses the whole bill until a person decides.</span></label>
              <label className={field + " max-w-xl"}>Describe it in their words (the retailer can see this)<textarea className={inputCls + " mt-1"} rows={3} name="detail" minLength={4} maxLength={300} required /></label>
            </div>
          )}
          {outcome === "payment" && (
            <label className={field}>Amount they say they paid (৳)<input className={inputCls + " mt-1 max-w-[11rem]"} name="amount" inputMode="numeric" pattern="[0-9০-৯,]+" required />
              <span className={hintCls}>This is only a report. If cash was handed over, record it in Money → Payments; it counts once the owner verifies it.</span></label>
          )}
          {outcome && outcome !== "dispute" && <label className={field + " max-w-xl"}>Note (optional)<input className={inputCls + " mt-1"} name="note" maxLength={300} /></label>}
          {error && <p role="alert" className="text-sm font-semibold text-[#a1261b]">{error}</p>}
          <div className="flex flex-wrap items-center gap-3"><button className={goldBtn + " min-h-11"} disabled={busy || refreshing || !outcome}>{busy ? "Saving…" : outcome === "stop" ? "Record: do not contact" : outcome === "dispute" ? "Open dispute" : "Save"}</button>{!outcome && <span className="text-xs text-vault-muted">Choose an outcome first.</span>}</div>
        </form>
      ) : null}
    </div>
  );
}

function Guide({ c }: { c: CaseProps }) {
  const lines: [string, string, string][] = [
    ["Start — say nothing about the bill yet", `আসসালামু আলাইকুম। আমি ${c.distributorName} থেকে ${c.staffName} বলছি। আমি কি দোকানের মালিক বা যিনি হিসাব দেখেন, তাঁর সঙ্গে কথা বলছি?`,
      `Hello, this is ${c.staffName} from ${c.distributorName}. Am I speaking with the owner, or the person who looks after the accounts?`],
    ["If it is someone else", "ঠিক আছে, ধন্যবাদ। উনাকে কখন পাওয়া যাবে? আমি তখন আবার ফোন করব।", "No problem, thank you. When is a good time to reach them? I'll call back then."],
    ["Once you know it is them", "এখন কি দুই মিনিট কথা বলা যাবে? আপনার হিসাবটা একটু মিলিয়ে নিতে চাই।", "Do you have two minutes? I'd like to check your account with you."],
    ["The bill", `আমাদের খাতায় ${c.number} মেমোতে ${formatTaka(c.remaining)} বাকি দেখাচ্ছে, তারিখ ছিল ${formatDateBD(c.dueDate, "bn")}। আপনার হিসাবের সঙ্গে কি মিলছে?`,
      `Our records show ${formatTaka(c.remaining)} open on bill ${c.number}, due ${c.dueLabel}. Does that match yours?`],
    ["If something is wrong", "বুঝতে পারছি। কী সমস্যা হয়েছে বলবেন? আমরা আগে বিষয়টা দেখব — এর মধ্যে এই টাকার কথা বলব না।", "I understand. What went wrong? We'll look into it first, and won't ask for this money meanwhile."],
    ["Agreeing a date", "কবে নাগাদ কত টাকা দিতে পারবেন বলে মনে হয়? আপনার সুবিধামতো বলুন।", "When do you think you could pay, and how much? Whatever works for you."],
    ["Before you hang up", "আমি এটা লিখে রাখছি। আপনার ফোনে একটা লিংক পাঠাব — সেখানে আপনি নিজে নিশ্চিত করবেন বা না বলবেন। নিশ্চিত করা মানে টাকা দেওয়া নয়।",
      "I'll write this down and send you a link — you confirm or decline it yourself. Confirming is not paying."],
  ];
  return (
    <details className="mt-4 border-t border-hairline pt-3 text-sm">
      <summary className="min-h-9 cursor-pointer font-semibold">What to say — Conversation guide (কী বলবেন)</summary>
      <p className="text-xs text-vault-muted">Suggestions, not a script. Never pressure, and never mention the bill before you know who you are speaking with.</p>
      <dl className="mt-3 grid gap-x-8 gap-y-3 md:grid-cols-2">
        {lines.map(([h, bn, en]) => (
          <div key={h}>
            <dt className="text-xs font-semibold text-vault-muted">{h}</dt>
            <dd lang="bn" className="mt-0.5 font-medium leading-relaxed">{bn}</dd>
            <dd className="text-xs text-vault-muted">{en}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

function ProposalNext({ c, proposal, inPerson }: { c: CaseProps; proposal: { id: number; amount: number; date: string }; inPerson: boolean }) {
  const [link, setLink] = useState("");
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);
  const [handover, setHandover] = useState(false);
  const [making, setMaking] = useState(false);
  async function makeLink() {
    if (making) return;
    setErr(""); setMaking(true);
    try {
      const r = await fetch("/api/retailer/links", { method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ shopId: c.shopId }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) { setErr(b.error || "The link could not be made."); return; }
      setLink(String(b.link));
    } catch { setErr("Could not reach DueMate. Check the connection and try again."); }
    finally { setMaking(false); }
  }
  const waText = `আসসালামু আলাইকুম। ${c.distributorName} থেকে আপনার বিল ও প্রস্তাবিত পরিশোধের তারিখ (${formatTaka(proposal.amount)}, ${formatDateBD(proposal.date, "bn")}) দেখুন। আপনি নিজে নিশ্চিত বা বাতিল করতে পারবেন — নিশ্চিত করা মানে টাকা দেওয়া নয়। লিংকটি ২৪ ঘণ্টা কাজ করবে: ${link}`;
  return (
    <section aria-label="Proposal waiting for the retailer" className={`${panel} p-4 text-sm`}>
      <h2 className="text-[0.95rem] font-semibold">Proposal waiting for the retailer · {formatTaka(proposal.amount)} by {formatDateBD(proposal.date)}</h2>
      <p className="mt-1 max-w-2xl text-vault-muted">Not a commitment until the retailer answers: on their own link, or in person with staff recording it while they are present. They can decline; that changes nothing else.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {!link && <button type="button" className={ghostBtn + " min-h-11"} disabled={making} onClick={makeLink}>{making ? "Making the link…" : <>Make the retailer&apos;s review link</>}</button>}
        {inPerson && <button type="button" className={ghostBtn + " min-h-11"} onClick={() => setHandover(true)}>Let the retailer answer on this device</button>}
      </div>
      {err && <p role="alert" className="mt-2 text-[#a1261b]">{err}</p>}
      {link && (
        <div className="mt-3 grid gap-2">
          <input readOnly value={link} className={inputCls + " max-w-xl"} aria-label="Retailer review link" onFocus={(e) => e.currentTarget.select()} />
          <div className="flex flex-wrap gap-2">
            <button type="button" className={ghostBtn + " min-h-11"} onClick={async () => {
              try { await copyText(link); setCopied(true); setErr(""); } catch (e) { setErr(e instanceof Error ? e.message : "Copy failed — select the link and copy it."); }
            }}>{copied ? "Copied" : "Copy link"}</button>
            {c.phone && <a className={ghostBtn + " inline-flex min-h-11 items-center"} target="_blank" rel="noreferrer"
              href={`https://wa.me/880${c.phone.slice(1)}?text=${encodeURIComponent(waText)}`}>Send on WhatsApp</a>}
          </div>
          <p className="text-xs text-vault-muted">Single use, valid for 24 hours. The retailer sees their bills and the proposal, and confirms or declines on their own phone.</p>
        </div>
      )}
      {handover && <Handover c={c} proposal={proposal} onClose={() => setHandover(false)} />}
    </section>
  );
}

// Full-screen hand-over: staff give the device to the retailer, who reads
// the terms in Bangla and types the amount to answer. Staff-attested —
// DueMate cannot verify who typed; the record says so.
function Handover({ c, proposal, onClose }: { c: CaseProps; proposal: { id: number; amount: number; date: string }; onClose: () => void }) {
  const [step, setStep] = useState<"staff" | "retailer" | "done">("staff");
  const [bn, setBn] = useState(true);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [result, setResult] = useState("");
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const L = (b: string, e: string) => (bn ? b : e);
  async function answer(decision: "confirm" | "decline") {
    setBusy(true); setMsg("");
    try {
      const r = await fetch(`/api/proposals/${proposal.id}/in-person`, { method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ decision, typedAmount: typed }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) { setMsg(b.error || L("সংরক্ষণ হয়নি।", "Not saved.")); return; }
      setResult(decision); setStep("done"); startRefresh(() => router.refresh());
    } catch { setMsg(L("সংরক্ষণ হয়েছে কি না জানা যায়নি। কর্মীকে দেখতে বলুন।", "It is not known whether this was saved. Ask the staff member to check.")); }
    finally { setBusy(false); }
  }
  return (
    <div role="dialog" aria-modal="true" aria-label="Retailer confirmation" className="fixed inset-0 z-50 overflow-y-auto bg-[#f4f6f5] p-5">
      <div className="mx-auto max-w-md">
        {step === "staff" && (<>
          <h2 className="text-xl font-semibold">Hand the device to the retailer</h2>
          <p className="mt-2 text-sm text-vault-muted">Hand the device to the retailer and let them read the terms and decide. They type the amount to confirm <b>or</b> to decline. This is recorded as staff-attested — DueMate cannot verify who typed — so only use it with the retailer present, and do not answer for them. Their own link is the stronger proof.</p>
          <div className="mt-5 flex flex-wrap gap-2">
            <button type="button" className={goldBtn} onClick={() => setStep("retailer")}>I have handed the device to the retailer</button>
            <button type="button" className={ghostBtn} onClick={onClose}>Cancel</button>
          </div>
        </>)}
        {step === "retailer" && (<>
          <div className="flex justify-end"><button type="button" className="min-h-11 text-sm text-vault-gold" onClick={() => setBn(!bn)}>{bn ? "English" : "বাংলা"}</button></div>
          <h2 lang={bn ? "bn" : "en"} className="text-xl font-semibold">{L("আপনার জন্য একটি প্রস্তাব", "A proposal for you")}</h2>
          <p lang={bn ? "bn" : "en"} className="mt-2">{L(`${c.distributorName} এর কর্মী লিখেছেন যে আপনি ${c.shopName} এর পক্ষ থেকে এই টাকা এই তারিখে দিতে পারবেন:`, `Staff from ${c.distributorName} wrote down that ${c.shopName} can pay:`)}</p>
          <p lang={bn ? "bn" : "en"} className="mt-3 rounded-md border border-hairline bg-white p-4 text-lg"><b>{formatTaka(proposal.amount)}</b> {L("তারিখ", "by")} <b>{formatDateBD(proposal.date, bn ? "bn" : "en")}</b><span className="block text-sm text-vault-muted">{L("বিল", "Bill")} {c.number}</span></p>
          <p lang={bn ? "bn" : "en"} className="mt-3 text-sm">{L("নিশ্চিত করলে এটি আপনার প্রতিশ্রুতি হবে। এটি টাকা পরিশোধ নয় — টাকা দেওয়ার পরেই বকেয়া কমবে। না বললে অন্য কিছু বদলাবে না।",
            "Confirming makes this your commitment. It is not a payment — your balance goes down only when you pay. Saying no changes nothing else.")}</p>
          <label lang={bn ? "bn" : "en"} className="mt-4 block text-sm font-semibold">{L("উত্তর দিতে টাকার অঙ্কটি লিখুন — নিশ্চিত বা না, দুটোর জন্যই", "Type the amount to answer — needed to confirm and to decline")}
            <input className={inputCls + " mt-1 text-lg"} inputMode="numeric" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" /></label>
          {msg && <p role="alert" className="mt-2 text-sm font-semibold text-[#a1261b]">{msg}</p>}
          <div className="mt-4 grid gap-2">
            <button type="button" className={goldBtn + " min-h-12"} disabled={busy || !typed} onClick={() => answer("confirm")}>{L("আমি নিশ্চিত করছি", "I confirm")}</button>
            <button type="button" className={ghostBtn + " min-h-12"} disabled={busy || !typed} onClick={() => answer("decline")}>{L("না, আমি রাজি নই", "No, I don't agree")}</button>
            <button type="button" className="min-h-11 text-sm text-vault-muted" onClick={onClose}>{L("আরও কথা বলতে চাই — এখন কিছু করব না", "I want to talk more — do nothing now")}</button>
          </div>
        </>)}
        {step === "done" && (<>
          <h2 lang={bn ? "bn" : "en"} className="text-xl font-semibold">{result === "confirm" ? L("ধন্যবাদ — নিশ্চিত হয়েছে", "Thank you — confirmed") : L("ধন্যবাদ — আপনি না বলেছেন", "Thank you — you said no")}</h2>
          <p lang={bn ? "bn" : "en"} className="mt-2">{L("এখন ডিভাইসটি কর্মীকে ফেরত দিন।", "Please hand the device back to the staff member.")}</p>
          <button type="button" className={goldBtn + " mt-5"} disabled={refreshing} onClick={onClose}>Back to DueMate (staff)</button>
        </>)}
      </div>
    </div>
  );
}
