"use client";
import {useRef, useState} from "react";
import {useRouter} from "next/navigation";
import {csrfHeaders} from "@/lib/csrf-client";
import {formatTaka} from "@/lib/format";
import {inputCls,goldBtn} from "@/lib/ui";
import type {QueueRow} from "./PriorityQueue";
import LiveCall from "./LiveCall";
import DateInput from "./DateInput";

const outcomes:Record<string,string>={
  missed:"No answer", callback:"Asked to speak later", proposal:"Full or partial terms discussed • awaiting retailer confirmation",
  dispute:"Bill challenged • open a dispute", help:"Cannot pay or needs a person • pause collection", stop:"Stop contact for this shop"
};

export default function ConversationReview({row:r}:{row:QueueRow}) {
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
  const ready=!r.disputed && r.policy?.allowed && r.permission && !r.noUsablePhone && !scheduled && !r.pending;
  const demoReady=r.demoReview && !r.disputed && !scheduled && !r.pending;
  return <div className="mt-2 text-sm leading-relaxed">
    {report && <p className="font-semibold">Staff report · {report.recorded} · {outcomes[report.result]}
      {report.date && <span> · {scheduled?"Review on":"Review due"} {report.date}</span>}</p>}
    <details className="mt-1">
      <summary className="cursor-pointer py-3 font-semibold text-vault-gold">Conversation brief &amp; outcome</summary>
      <p className="font-semibold">Verify identity privately before discussing any balance.</p>
      <p>Due {r.dueDate} · {r.daysLate ? r.daysLate+" days overdue":"no overdue days"}</p>
      <p>Ask what fits this week. DueMate checks the retailer’s limit when you review terms.</p>
      {r.lastPromise && <p>Last promise · {r.lastPromise} · No payment implied</p>}
      {r.latestCall && <p>Call log · {r.latestCall.createdAt.slice(0,10)} · {r.latestCall.outcome || r.latestCall.status}</p>}
      {r.pending && <a className="block py-2 font-semibold" href="/dashboard/settlement">Check pending cash or credits before asking for payment</a>}
      {r.disputed && <a className="block py-2 font-semibold" href="/dashboard/disputes">Check holds and disputes first</a>}
      {ready ? <p lang="bn" className="my-2 rounded-lg border border-hairline p-3">দোকানের দায়িত্বে যিনি আছেন তাঁর সঙ্গে কি কথা বলছি? এখন কথা বলা যাবে? আমাদের হিসাবে {r.number} চালানে {formatTaka(r.amount)} বাকি। আপনার হিসাব কি মিলছে? না মিললে আগে ভুলটা দেখি।</p>
        : <p className="my-2">Review only. Do not initiate contact.</p>}
      {(ready || demoReady) && r.shopId && (together ?
        <LiveCall companion key={r.version} shops={[{shopId:r.shopId,shopName:r.shopName,invoiceId:r.invoiceId,
          number:r.number,amount:r.amount,remaining:r.amount,disputed:false,disputeReason:null,permission:r.permission || !!demoReady,
          consentLabel:r.consentLabel,phone:null}]}/> :
        <button className="my-2 min-h-11 rounded-lg border border-hairline px-3 font-semibold" onClick={()=>showTogether(true)}>
          {demoReady?"Practice together on demo data":"Retailer present? Review terms together"}
        </button>)}
      <p className="text-vault-muted">Log an interaction that already happened. No dialing, audio recording or automatic retries. A review date appears here only. Verify who is speaking before mentioning a bill.</p>
      {saved ? <div><p role="status">{saved}</p><button className="min-h-11 font-semibold text-vault-gold" type="button" onClick={()=>{key.current="";select("");setDate("");setSaved("");}}>Record another interaction</button></div> :
      <form className="mt-2 grid min-w-0 gap-3" onSubmit={async e=>{
        e.preventDefault();
        if(busy || !result) return;
        const data=new FormData(e.currentTarget);
        key.current ||= crypto.randomUUID();
        setBusy(true);setError("");
        try {
          const res=await fetch("/api/follow-up",{method:"POST",headers:{...csrfHeaders(),"Content-Type":"application/json"},
            body:JSON.stringify({key:key.current,invoiceId:r.invoiceId,version:r.version,result,date,
              category:data.get("category"),detail:data.get("detail")})});
          const body=await res.json();
          if(!res.ok){setError(body.error||"Refresh and check the result.");return;}
          setSaved(result==="stop"?"Call permission withdrawn for this shop.":result==="dispute"?"Dispute opened. Collection paused.":result==="help"?"Human review requested. Collection paused.":"Report saved. Balance unchanged.");
          router.refresh();
        } catch {setError("Result unknown. Retry the same entry or reload to check.");}
        finally {setBusy(false);}
      }}>
        <label>What happened?
          <select className={inputCls} required disabled={busy} value={result} onChange={e=>{select(e.target.value);setError("");}}>
            <option value="">Choose an outcome</option>
            {Object.entries(outcomes).filter(([k])=>!r.disputed||k==="stop").map(([k,v])=><option value={k} key={k}>{v}</option>)}
          </select>
        </label>
        {["missed","callback"].includes(result) && <label>Review date (within 90 days)
          <DateInput value={date} onChange={setDate} ariaLabel="Review date" className={inputCls} required/></label>}
        {result==="proposal" && <p>Read the invoice, amount and date back. The retailer must review and confirm on their own bill page. This entry creates no promise.</p>}
        {result==="dispute" && <>
          <label>Issue<select className={inputCls} name="category" required>
            <option value="">Choose the issue</option><option value="MISSING_PAYMENT">Missing payment</option>
            <option value="RETURN">Return or damage</option><option value="WRONG_CHARGE">Wrong charge</option><option value="OTHER">Other</option>
          </select></label>
          <label>What needs checking? Omit private details.<textarea className={inputCls} name="detail" minLength={4} maxLength={300} required/></label>
        </>}
        {error && <p role="alert">{error}</p>}
        <button className={goldBtn} disabled={busy||!result}>{busy?"Saving…":result==="stop"?"Withdraw shop permission":result==="dispute"?"Open dispute":result==="help"?"Pause and request review":"Save staff report"}</button>
      </form>}
    </details>
  </div>;
}
