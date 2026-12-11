"use client";
import {useState} from "react";
import {useRouter} from "next/navigation";
import {csrfHeaders} from "@/lib/csrf-client";
import {goldBtn,inputCls} from "@/lib/ui";

export default function AllocationReview({paymentId,reversed=false}:{paymentId:number;reversed?:boolean}){
 const router=useRouter(),[message,setMessage]=useState(""),[busy,setBusy]=useState(false);
 return <details><summary>Review allocation #{paymentId}</summary><form className="grid gap-2" onSubmit={async e=>{
   e.preventDefault();const form=new FormData(e.currentTarget),reason=form.get("reason");setBusy(true);
   try{const res=await fetch("/api/payments/reverse",{method:"POST",headers:{...csrfHeaders(),"Content-Type":"application/json"},body:JSON.stringify({paymentId,reason,...(reversed?{action:"review",amount:Number(form.get("amount"))}:{})})});
   const data=await res.json();setMessage(res.ok && reversed?"Review recorded.":res.ok?"Allocation reversed. The original receipt records the reversal.":data.error);if(res.ok)router.refresh();}
   catch{setMessage("Connection interrupted. Review the payment history before retrying.");}finally{setBusy(false);}
 }}>{reversed&&<label>Amount to reallocate to this invoice (BDT)<input className={inputCls} name="amount" type="number" min="0" step="1" required/></label>}<label>Owner review reason<input name="reason" required minLength={4} maxLength={500} className={inputCls}/></label>
 <p>{reversed?"This closes the review. Enter zero to leave the full amount unallocated. Any unused amount stays unallocated.":"Reversing removes this amount from verified collections and preserves its history."}</p><button className={goldBtn} disabled={busy}>{reversed?"Complete allocation review":"Reverse allocation"}</button><p role="status">{message}</p></form></details>;
}
