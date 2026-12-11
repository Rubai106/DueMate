"use client";
import {useState} from "react";
import {useRouter} from "next/navigation";
import {csrfHeaders} from "@/lib/csrf-client";
import {cardCls,goldBtn,inputCls} from "@/lib/ui";

export default function ContactCorrection({shops}:{shops:{id:number;name:string;phone:string}[]}) {
  const router=useRouter();
  const [busy,setBusy]=useState(false),[message,setMessage]=useState("");
  if(!shops.length)return null;
  return <details className={cardCls+" mt-6 text-left"}><summary>Correct a retailer contact</summary>
    <p className="my-3">Changing the number revokes the old retailer access, contact permission and capacity invitations. A linked relationship becomes private.</p>
    <form className="grid gap-3" onSubmit={async e=>{
      e.preventDefault();
      const form=e.currentTarget,data=new FormData(form),shop=shops.find(s=>s.id===Number(data.get("shopId")));
      if(!shop)return;
      setBusy(true);
      try {
        const response=await fetch("/api/shops",{method:"PATCH",headers:{...csrfHeaders(),"Content-Type":"application/json"},
          body:JSON.stringify({...Object.fromEntries(data),previousPhone:shop.phone})});
        if(response.ok){form.reset();router.refresh();setMessage("Contact saved.");}
        else setMessage((await response.json()).error);
      }catch{setMessage("Connection interrupted. Reload the relationship before retrying.");}finally{setBusy(false);}
    }}>
    <label>Current relationship<select required name="shopId" className={inputCls}><option value="">Choose a shop</option>{shops.map(s=><option key={s.id} value={s.id}>{s.name} · {s.phone||"No number"}</option>)}</select></label>
    <label>Corrected Bangladesh number<input className={inputCls} required type="tel" name="phone"/></label>
    <label>Reason for correction<input className={inputCls} required minLength={4} maxLength={500} name="reason"/></label>
    <button className={goldBtn} disabled={busy}>Save contact correction</button><p role="status">{message}</p>
    </form></details>;
}
