"use client";
import {useState} from "react";
import {useRouter} from "next/navigation";
import {csrfHeaders} from "@/lib/csrf-client";
import {goldBtn,inputCls} from "@/lib/ui";
import {formatTaka} from "@/lib/format";

// Historical reconciliation (v0.21.0): shown only to the owner once every
// historical case on an invoice is decided. Each choice states its financial
// effect before the owner confirms it.
export default function HistoryReconcile({invoiceId,number,face,verified,remainder}:{invoiceId:number;number:string;face:number;verified:number;remainder:number}){
 const router=useRouter();
 const [message,setMessage]=useState(""),[busy,setBusy]=useState(false),[choice,setChoice]=useState("");
 const effect=choice==="reopen"
  ?`Invoice ${number} becomes Open with ${formatTaka(remainder)} to collect. The retailer must confirm or dispute the new balance before any agreement.`
  :choice==="write_off"
  ?`Invoice ${number} stays Settled. ${formatTaka(remainder)} is recorded as written off — it is not counted as money collected.`
  :"";
 return <form className="mt-3 grid gap-2 rounded border border-amber-300/40 p-3" aria-label={`Reconcile invoice ${number}`} onSubmit={async e=>{
   e.preventDefault();const data=new FormData(e.currentTarget);setBusy(true);setMessage("");
   try{
    const r=await fetch("/api/payments/history/reconcile",{method:"POST",headers:{...csrfHeaders(),"Content-Type":"application/json"},
      body:JSON.stringify({invoiceId,decision:data.get("decision"),reason:data.get("reason")})});
    const response=await r.json().catch(()=>({error:"Unexpected server response. Reload before retrying."}));
    setMessage(r.ok?"Reconciliation recorded.":response.error);if(r.ok)router.refresh();
   }catch{setMessage("Connection interrupted. Reload the page to see whether the decision was recorded before retrying.");}finally{setBusy(false);}
 }}>
  <p><strong>Review complete — reconciliation needed.</strong> Face value {formatTaka(face)} · verified payments {formatTaka(verified)} · unverified remainder {formatTaka(remainder)}.</p>
  <label>Reconciliation decision<select className={inputCls} name="decision" required value={choice} onChange={e=>setChoice(e.target.value)}>
   <option value="">Choose a decision</option>
   {remainder>0&&<option value="reopen">Reopen and collect the verified remainder</option>}
   <option value="write_off">Keep settled and write off the remainder</option></select></label>
  {effect&&<p role="note">{effect}</p>}
  <label>Reason (kept in the audit history)<input name="reason" className={inputCls} minLength={4} maxLength={500} required/></label>
  <button className={goldBtn} disabled={busy||!choice}>Record reconciliation</button><p role="status" aria-live="polite">{message}</p></form>;
}
