"use client";
import {useState} from "react";
import {useRouter} from "next/navigation";
import {csrfHeaders} from "@/lib/csrf-client";
import {goldBtn,inputCls} from "@/lib/ui";

export default function AllocationReview({paymentId}:{paymentId:number}){
 const router=useRouter(),[message,setMessage]=useState(""),[busy,setBusy]=useState(false);
 return <details><summary>Review allocation #{paymentId}</summary><form className="grid gap-2" onSubmit={async e=>{
   e.preventDefault();const reason=new FormData(e.currentTarget).get("reason");setBusy(true);
   try{const res=await fetch("/api/payments/reverse",{method:"POST",headers:{...csrfHeaders(),"Content-Type":"application/json"},body:JSON.stringify({paymentId,reason})});
   const data=await res.json();setMessage(res.ok?"Allocation reversed. The original receipt records the reversal.":data.error);if(res.ok)router.refresh();}
   catch{setMessage("Connection interrupted. Review the payment history before retrying.");}finally{setBusy(false);}
 }}><label>Reason for reversal<input name="reason" required minLength={4} maxLength={500} className={inputCls}/></label>
 <p>Reversing removes this amount from verified collections and preserves its history.</p><button className={goldBtn} disabled={busy}>Reverse allocation</button><p role="status">{message}</p></form></details>;
}
