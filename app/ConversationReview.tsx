"use client";
import {useRef, useState} from "react";
import {useRouter} from "next/navigation";
import {csrfHeaders} from "@/lib/csrf-client";
import {formatTaka} from "@/lib/format";
import {inputCls,goldBtn} from "@/lib/ui";
import type {QueueRow} from "./PriorityQueue";
import LiveCall from "./LiveCall";
import { consentStateLine } from "./ConsentUnblock";
import DateInput from "./DateInput";

// v0.24.0 — Call Companion. A guide for a human-led phone call or visit,
// in the order privacy requires:
//   1. how you are speaking (your own phone, or in person),
//   2. who is speaking — no account detail before identity is confirmed,
//   3. whether now is a good time,
//   4. only then the bill and balance,
//   5. what actually happened, recorded as a structured outcome.
// DueMate does not place, hear, record or detect calls. "Open dialler"
// hands the number to the phone's own dialler (tel:), nothing more. No
// outcome creates a commitment: terms the retailer proposed or agreed to
// on the phone become a proposal that the retailer confirms themselves.

type Channel = "phone" | "in_person" | "visit";
type Identity = "verified" | "not_verified" | "wrong_party";

const OUTCOMES: Record<string, {label:string; needsIdentity?:boolean; date?:"required"|"optional"}> = {
  missed: {label:"No answer", date:"required"},
  callback: {label:"Callback requested", date:"required"},
  unavailable: {label:"Retailer unavailable (someone else answered)", date:"optional"},
  identity_failed: {label:"Identity not verified — nothing disclosed"},
  discussed: {label:"Terms discussed — nothing proposed", needsIdentity:true},
  proposed: {label:"Retailer proposed an amount and date", needsIdentity:true},
  accepted: {label:"Retailer said yes to specific terms", needsIdentity:true},
  dispute: {label:"Dispute raised", needsIdentity:true},
  payment_reported: {label:"Payment reported (not yet verified)", needsIdentity:true},
  help: {label:"Help requested — pause collection"},
  contact_changed: {label:"Contact preference changed"},
  declined: {label:"Follow-up declined", date:"optional"},
  stop: {label:"Stop contact for this shop"},
};
const LEGACY: Record<string,string> = {proposal:"Terms discussed (recorded before v0.24 — not a proposal)"};
const label = (r:string) => OUTCOMES[r]?.label ?? LEGACY[r] ?? r;

const DISPUTE_TYPES: [string,string][] = [
  ["WRONG_AMOUNT","Incorrect invoice amount"],["DAMAGED_OR_MISSING","Missing or damaged products"],["DELIVERY","Delivery disagreement"],
  ["DUPLICATE_INVOICE","Duplicate invoice"],["PAYMENT_ALLOCATION","Payment not credited correctly"],["MISSING_PAYMENT","Says the bill is already paid"],
  ["RETURN","Return or adjustment disagreement"],["OTHER","Other (explain)"],
];
// tel: in international form (+880…) so it dials correctly from any SIM.
const telHref = (p:string) => "tel:" + (/^01\d{9}$/.test(p) ? "+880" + p.slice(1) : /^8801\d{9}$/.test(p) ? "+" + p : p);
const CONTACT_PREF: Record<string,string> = {phone:"Phone call",in_person:"In person / SR visit",retailer_link:"Bill link",whatsapp:"WhatsApp message"};

export default function ConversationReview({row:r}:{row:QueueRow}) {
  const [channel,setChannel]=useState<Channel|"">("");
  const [identity,setIdentity]=useState<Identity|"">("");
  const [willing,setWilling]=useState<""|"yes"|"no">("");
  const [together,showTogether]=useState(false);
  const [result,select]=useState("");
  const [date,setDate]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [saved,setSaved]=useState("");
  const key=useRef("");
  const router=useRouter();
  const report=r.review;
  const scheduled=report?.date && report.date>(r.today??"");
  const disclosed = identity==="verified" && willing==="yes";
  const phoneBlocked = !r.phone || !r.permission;
  // The two blocks are different problems with different fixes, so
  // they are named separately — never "no number or permission".
  // r.phone is also withheld after a withdrawal, so the number is
  // blamed only when no usable number is actually on file.
  const phoneBlockReasons = [
    ...(r.noUsablePhone ? ["No usable phone number is on file for this shop."] : []),
    ...(!r.permission
      ? [r.consentBlockedState
          ? consentStateLine(r.consentBlockedState, r.consentWithdrawnAt)
          : "No active call permission is on record for this shop."]
      : []),
  ];
  const allowed = Object.keys(OUTCOMES).filter(k=>{
    if(r.disputed) return ["stop","contact_changed","identity_failed","missed","unavailable"].includes(k);
    if(!identity) return false;
    if(identity!=="verified") return ["missed","unavailable","identity_failed","stop","contact_changed","declined","help"].includes(k)
      && (k!=="missed" || channel==="phone");
    if(willing==="no") return ["callback","declined","help","stop","contact_changed"].includes(k);
    if(k==="identity_failed") return false;
    if(k==="missed") return false;
    return true;
  });
  const reset=()=>{key.current="";select("");setDate("");setSaved("");setChannel("");setIdentity("");setWilling("");showTogether(false);};

  return <div className="mt-2 text-sm leading-relaxed">
    {report && <p className="font-semibold">Last staff report · {report.recorded} · {label(report.result)}
      {report.date && <span> · {scheduled?"Review on":"Review due"} {report.date}</span>}</p>}
    <details className="mt-1">
      <summary className="cursor-pointer py-3 font-semibold text-vault-gold">Call companion · record a conversation</summary>

      {/* Context for staff — not to be read out before step 2. */}
      <section aria-label="Before the conversation" className="rounded-lg border border-hairline p-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-vault-muted">For you only — do not read out yet</p>
        <p className="mt-1">{r.shopName} · {r.number} · due {r.dueDate}{r.daysLate ? ` · ${r.daysLate} days overdue` : " · not overdue"} · remaining {formatTaka(r.amount)}</p>
        {r.lastPromise && <p>Last commitment · {r.lastPromise} · a commitment is not a payment</p>}
        {r.openProposal && <p>Proposal awaiting the retailer · {formatTaka(r.openProposal.amount)} by {r.openProposal.date}{r.openProposal.retailerSaidYes ? " · they said yes by phone, not yet confirmed" : ""}</p>}
        {r.disputeDecision && <p>Earlier dispute decision · {r.disputeDecision}</p>}
        {r.preferredContact && <p>Prefers · {CONTACT_PREF[r.preferredContact] ?? r.preferredContact}</p>}
        <ul className="mt-1 list-disc pl-5">
          {r.disputed && <li><a className="font-semibold" href="/dashboard/disputes">Under dispute — no payment request. Check the dispute first.</a></li>}
          {r.pending && <li><a className="font-semibold" href="/dashboard/settlement">Cash or a credit note is waiting for a check — verify it before asking for money.</a></li>}
          {r.noUsablePhone && <li>No usable phone number on file — meet in person or send the bill link. Adding a number does not by itself grant call permission.</li>}
          {!r.permission && <li>{r.consentBlockedState ? consentStateLine(r.consentBlockedState, r.consentWithdrawnAt) : "No active permission for phone contact."} Speak only if the retailer starts the conversation.{r.consentBlockedState ? " How to unblock is shown on the row above." : ""}</li>}
          {scheduled && <li>A review is scheduled for {report?.date} — avoid contacting before then unless the retailer asks.</li>}
        </ul>
      </section>

      {saved ? <div className="mt-3"><p role="status" className="font-semibold">{saved}</p>
        <button className="min-h-11 font-semibold text-vault-gold" type="button" onClick={reset}>Record another conversation</button></div> : <>

      {/* Step 1 — how */}
      <fieldset className="mt-3">
        <legend className="font-semibold">1 · How are you speaking with the retailer?</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" aria-pressed={channel==="phone"} disabled={phoneBlocked} onClick={()=>{setChannel("phone");setIdentity("");setWilling("");}}
            className={`min-h-11 rounded-lg border px-3 ${channel==="phone"?"border-vault-gold font-semibold":"border-hairline"} disabled:cursor-not-allowed disabled:text-vault-muted/60`}>On my phone</button>
          <button type="button" aria-pressed={channel==="in_person"} onClick={()=>{setChannel("in_person");setIdentity("");setWilling("");}}
            className={`min-h-11 rounded-lg border px-3 ${channel==="in_person"?"border-vault-gold font-semibold":"border-hairline"}`}>Retailer is here in person</button>
          <button type="button" aria-pressed={channel==="visit"} onClick={()=>{setChannel("visit");setIdentity("");setWilling("");}}
            className={`min-h-11 rounded-lg border px-3 ${channel==="visit"?"border-vault-gold font-semibold":"border-hairline"}`}>Shop visit</button>
        </div>
        {phoneBlocked && <p className="mt-2 text-vault-muted">On my phone is disabled — {phoneBlockReasons.join(" ")}{r.consentBlockedState ? " How to unblock is shown on the row above." : ""} Use in person or a shop visit.</p>}
        {channel==="phone" && r.phone && <p className="mt-2">
          <a className="inline-flex min-h-11 items-center rounded-lg border border-hairline px-3 font-semibold" href={telHref(r.phone)}>Open dialler · {r.phone}</a>
          <span className="ml-2 text-vault-muted">Your phone makes the call. DueMate cannot see whether it connects, and nothing is recorded.</span></p>}
      </fieldset>

      {/* Step 2 — identity, before anything about the account */}
      {channel && !r.disputed && <fieldset className="mt-3">
        <legend className="font-semibold">2 · Who is speaking? Say nothing about the bill yet.</legend>
        <p lang="bn" className="mt-1 rounded-lg border border-hairline p-2">আসসালামু আলাইকুম। আমি আপনার পরিবেশকের অফিস থেকে বলছি। দোকানের মালিক বা যিনি হিসাব দেখেন, তাঁর সঙ্গে কি কথা বলছি?</p>
        <p className="text-vault-muted">“Hello, I'm calling from your distributor's office. Am I speaking with the owner, or the person who handles the accounts?” Confirm it is them (their name, the shop, or someone you already know). If unsure, treat it as not verified.</p>
        <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label="Identity">
          {([["verified","Owner or authorised person — confirmed"],["not_verified","Could not confirm who it is"],["wrong_party","Wrong person or wrong number"]] as [Identity,string][]).map(([k,v])=>
            <label key={k} className={`flex min-h-11 items-center gap-2 rounded-lg border px-3 ${identity===k?"border-vault-gold":"border-hairline"}`}>
              <input className="accent-vault-gold" type="radio" name={`id-${r.invoiceId}`} checked={identity===k} onChange={()=>{setIdentity(k);setWilling("");select("");}}/>{v}</label>)}
        </div>
        {identity && identity!=="verified" && <p className="mt-2 font-semibold">Do not mention the bill or any amount. Record the outcome and end politely.</p>}
      </fieldset>}

      {/* Step 3 — willingness */}
      {identity==="verified" && !r.disputed && <fieldset className="mt-3">
        <legend className="font-semibold">3 · Is now a good time to talk about the account?</legend>
        <p lang="bn" className="mt-1">এখন কি হিসাব নিয়ে একটু কথা বলা যাবে?</p>
        <div className="mt-2 flex gap-2">
          {(["yes","no"] as const).map(v=><label key={v} className={`flex min-h-11 items-center gap-2 rounded-lg border px-3 ${willing===v?"border-vault-gold":"border-hairline"}`}>
            <input className="accent-vault-gold" type="radio" name={`ok-${r.invoiceId}`} checked={willing===v} onChange={()=>{setWilling(v);select("");}}/>{v==="yes"?"Yes":"Not now"}</label>)}
        </div>
      </fieldset>}

      {/* Step 4 — the account, only now */}
      {disclosed && <section aria-label="Talk about the account" className="mt-3 rounded-lg border border-vault-gold/50 p-3">
        <p className="font-semibold">4 · Now you can discuss the bill</p>
        <p lang="bn" className="mt-1">আমাদের হিসাবে {r.number} চালানে {formatTaka(r.amount)} বাকি আছে, বকেয়ার তারিখ {r.dueDate}। আপনার হিসাবের সঙ্গে কি মিলছে? না মিললে আগে ভুলটা দেখি।</p>
        <p className="text-vault-muted">Check their records first. Ask what fits their week; never pressure. A date they mention is only a proposal until they confirm it themselves.</p>
        {channel!=="phone" && r.shopId && (together
          ? <LiveCall companion key={r.version} shops={[{shopId:r.shopId,shopName:r.shopName,invoiceId:r.invoiceId,number:r.number,amount:r.amount,
              remaining:r.amount,disputed:false,disputeReason:null,permission:true,consentLabel:r.consentLabel,phone:null}]}/>
          : <button type="button" className="mt-2 min-h-11 rounded-lg border border-hairline px-3 font-semibold" onClick={()=>showTogether(true)}>
              Retailer confirms terms here — read back together</button>)}
        {channel!=="phone" && <p className="mt-1 text-vault-muted">The read-back shows the retailer the exact invoice, amount and date; the commitment is created only when they type their own yes.</p>}
      </section>}

      {/* Step 5 — what happened */}
      {(identity || r.disputed) && <form className="mt-3 grid min-w-0 gap-3" onSubmit={async e=>{
        e.preventDefault();
        if(busy || !result) return;
        const data=new FormData(e.currentTarget);
        key.current ||= crypto.randomUUID();
        setBusy(true);setError("");
        try {
          const res=await fetch("/api/follow-up",{method:"POST",headers:{...csrfHeaders(),"Content-Type":"application/json"},
            body:JSON.stringify({key:key.current,invoiceId:r.invoiceId,version:r.version,result,date,
              channel:channel||"phone",identity:identity||"not_verified",
              amount:data.get("amount")?Number(data.get("amount")):undefined,proposedDate:data.get("proposedDate")||undefined,
              category:data.get("category"),detail:data.get("detail"),note:data.get("note")||undefined,
              preferredContact:data.get("preferredContact")||undefined})});
          const body=await res.json();
          if(!res.ok){setError(body.error||"Not saved. Refresh and check.");return;}
          setSaved(result==="stop"?"Contact permission withdrawn for this shop.":result==="dispute"?"Dispute opened. Collection paused for this bill."
            :result==="help"?"Human review requested. Collection paused."
            :["proposed","accepted"].includes(result)?"Proposal recorded — awaiting the retailer's own confirmation on their bill link or in person. No commitment yet."
            :result==="payment_reported"?"Report saved. Nothing is counted until the cash is recorded and the owner verifies it in Settlement."
            :"Saved. The balance is unchanged.");
          router.refresh();
        } catch {setError("Result unknown. Press save again — the same entry will not be recorded twice.");}
        finally {setBusy(false);}
      }}>
        <label className="font-semibold">5 · What happened?
          <select className={inputCls} required disabled={busy} value={result} onChange={e=>{select(e.target.value);setError("");}}>
            <option value="">Choose an outcome</option>
            {allowed.map(k=><option value={k} key={k}>{OUTCOMES[k].label}</option>)}
          </select>
        </label>
        {OUTCOMES[result]?.date && <label>{OUTCOMES[result].date==="required"?"Follow up on":"Follow up on (optional)"} (within 90 days)
          <DateInput value={date} onChange={setDate} ariaLabel="Follow-up date" className={inputCls} required={OUTCOMES[result].date==="required"}/></label>}
        {["proposed","accepted"].includes(result) && <>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>Amount (৳)<input className={inputCls} name="amount" inputMode="numeric" pattern="[0-9]+" required/></label>
            <label>Date (yyyy-mm-dd)<input className={inputCls} name="proposedDate" placeholder="2026-12-30" pattern="\d{4}-\d{2}-\d{2}" required/></label>
          </div>
          <p className="text-vault-muted">{result==="accepted"
            ? "Recorded as “the retailer said yes by phone/in conversation”. It is not a commitment until the retailer confirms on their bill link or reads it back in person."
            : "Recorded as the retailer's proposal. It becomes a commitment only when the retailer confirms it."} DueMate checks the balance and their weekly limit now.</p>
        </>}
        {result==="dispute" && <>
          <label>Type<select className={inputCls} name="category" required><option value="">Choose the issue</option>
            {DISPUTE_TYPES.map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
          <label>Amount in dispute (৳, leave empty if all)<input className={inputCls} name="amount" inputMode="numeric" pattern="[0-9]+"/></label>
          <label>What needs checking? The retailer can see this; omit private details.<textarea className={inputCls} name="detail" minLength={4} maxLength={300} required/></label>
        </>}
        {result==="payment_reported" && <>
          <label>Amount they say was paid (৳)<input className={inputCls} name="amount" inputMode="numeric" pattern="[0-9]+" required/></label>
          <p className="text-vault-muted">This is a report, not money. Record cash received in Settlement; the owner verifies it before it counts.</p>
        </>}
        {result==="contact_changed" && <label>New preference<select className={inputCls} name="preferredContact" required>
          <option value="">Choose</option>{Object.entries(CONTACT_PREF).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>}
        {result && result!=="dispute" && <label>Note (optional, 300 characters)<input className={inputCls} name="note" maxLength={300}/></label>}
        {error && <p role="alert">{error}</p>}
        <button className={goldBtn} disabled={busy||!result}>{busy?"Saving…":result==="stop"?"Withdraw contact permission":result==="dispute"?"Open dispute":result==="help"?"Pause and request review":"Save outcome"}</button>
      </form>}
      </>}
    </details>
  </div>;
}
