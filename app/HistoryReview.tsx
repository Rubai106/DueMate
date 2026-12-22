"use client";
import {useState} from "react";
import {useRouter} from "next/navigation";
import {csrfHeaders} from "@/lib/csrf-client";
import {goldBtn,inputCls} from "@/lib/ui";

export default function HistoryReview({id,decided}:{id:number;decided:boolean}){
 const router=useRouter();
 const [message,setMessage]=useState(""),[busy,setBusy]=useState(false);
 return <form className="mt-3 grid max-w-xl gap-3 text-sm" onSubmit={async e=>{
   e.preventDefault();const form=e.currentTarget;const data=new FormData(form);setBusy(true);
   try{
    const r=await fetch("/api/payments/history",{method:"POST",headers:{...csrfHeaders(),"Content-Type":"application/json"},body:JSON.stringify({id,...Object.fromEntries(data)})});
    const response=await r.json();setMessage(r.ok?"Decision recorded.":response.error);if(r.ok){form.reset();router.refresh();}
   }catch{setMessage("Connection interrupted. Reload the case before retrying.");}finally{setBusy(false);}
 }}>
 <label className="font-medium">Review decision<select className={inputCls+" mt-1"} name="decision" required>{decided?<option value="reverse">Reverse previous decision</option>:<><option value="">Choose outcome</option><option value="substantiated">Substantiated operational bKash payment</option><option value="nonoperational">Confirmed sandbox or simulation</option><option value="insufficient">Insufficient evidence</option><option value="correction">Refer for correction</option></>}</select></label>
 <label className="font-medium">Evidence reference or reversal reason<input name="support" className={inputCls+" mt-1"} minLength={4} maxLength={500} required/></label>
 {!decided&&<label className="font-medium">Provider transaction ID for an operational payment<input name="identity" className={inputCls+" mt-1"} maxLength={100}/></label>}
 <button className={goldBtn+" min-h-11 sm:justify-self-start"} disabled={busy}>{busy?"Recording…":"Record owner decision"}</button><p role="status">{message}</p></form>;
}
