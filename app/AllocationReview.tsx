"use client";
import {useRef,useState} from "react";
import {useRouter} from "next/navigation";
import {csrfHeaders} from "@/lib/csrf-client";
import {ghostBtn,goldBtn,inputCls} from "@/lib/ui";

// v0.28.0: a native dialog instead of a form unfolding inside a table cell.
// The browser traps focus, Escape closes it, and focus returns to the row.
export default function AllocationReview({paymentId,reversed=false,about=""}:{paymentId:number;reversed?:boolean;about?:string}){
 const router=useRouter(),[message,setMessage]=useState<{ok:boolean;text:string}|null>(null),[busy,setBusy]=useState(false);
 const box=useRef<HTMLDialogElement>(null);
 const title=reversed?"Review reversed allocation":"Reverse this allocation";
 return <>
 <button type="button" aria-haspopup="dialog" aria-label={`Review allocation #${paymentId}`} onClick={()=>{setMessage(null);box.current?.showModal();}}
  className="min-h-11 whitespace-nowrap rounded-lg px-2 text-sm font-semibold text-vault-gold hover:bg-accent-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold sm:min-h-9">Review</button>
 <dialog ref={box} aria-labelledby={`ar-${paymentId}`} className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border border-hairline bg-surface p-0 text-left text-vault-ink shadow-pop backdrop:bg-black/40">
 <div className="grid gap-3 p-5 text-sm">
 <h2 id={`ar-${paymentId}`} className="text-base font-semibold">{title}</h2>
 <p className="text-vault-muted">#{paymentId}{about&&` · ${about}`}</p>
 {!message?.ok&&<form className="grid gap-3" onSubmit={async e=>{
   e.preventDefault();const form=new FormData(e.currentTarget),reason=form.get("reason");setBusy(true);setMessage(null);
   try{const res=await fetch("/api/payments/reverse",{method:"POST",headers:{...csrfHeaders(),"Content-Type":"application/json"},body:JSON.stringify({paymentId,reason,...(reversed?{action:"review",amount:Number(form.get("amount")),...(form.get("remainder")?{remainder:form.get("remainder")}:{})}:{})})});
   const data=await res.json();setMessage({ok:res.ok,text:res.ok && reversed?"Review recorded.":res.ok?"Allocation reversed. The original receipt records the reversal.":data.error});if(res.ok)router.refresh();}
   catch{setMessage({ok:false,text:"Connection interrupted. Review the payment history before retrying."});}finally{setBusy(false);}
 }}><p>{reversed?"This closes the review for good. Enter zero if none of it belongs on this bill.":"Reversing removes this amount from verified collections and preserves its history."}</p>
 {reversed&&<label className="font-medium">Amount to reallocate to this invoice (BDT)<input className={inputCls+" mt-1"} name="amount" type="number" min="0" step="1" required/></label>}
 {reversed&&<label className="font-medium">Any amount you do not put back<select name="remainder" defaultValue="" className={inputCls+" mt-1"}>
 <option value="">Leave as history only</option><option value="received">Cash was received — keep it unallocated</option><option value="not_received">The money was never received</option></select>
 <span className="mt-1 block text-xs font-normal text-vault-muted">Kept cash appears under “Confirmed cash awaiting allocation”, ready for the right bill.</span></label>}
 <label className="font-medium">Owner review reason<input name="reason" required minLength={4} maxLength={500} className={inputCls+" mt-1"}/></label>
 {message&&<p role="alert" className="text-[#b3261e]">{message.text}</p>}
 <div className="flex flex-wrap justify-end gap-2"><button type="button" className={ghostBtn+" min-h-11"} onClick={()=>box.current?.close()}>Cancel</button>
 <button className={goldBtn+" min-h-11"} disabled={busy}>{busy?"Saving…":reversed?"Complete allocation review":"Reverse allocation"}</button></div></form>}
 {message?.ok&&<><p role="status" className="rounded-lg border border-[#bcdcc4] bg-[#eef7f0] px-3 py-2 text-[#1d5b2c]">{message.text}</p>
 <button type="button" autoFocus className={ghostBtn+" min-h-11 justify-self-end"} onClick={()=>box.current?.close()}>Close</button></>}
 </div></dialog></>;
}
