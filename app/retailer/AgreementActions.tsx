"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { csrfHeaders } from "@/lib/csrf-client";
import { inputCls, goldBtn } from "@/lib/ui";
import DateInput from "../DateInput";
import { formatTaka } from "@/lib/format";

export function AgreementActions({invoiceId,version,bn,held}:{invoiceId:number;version:number;bn:boolean;held:boolean}) {
  const router=useRouter();
  const [amount,setAmount]=useState(""),[date,setDate]=useState(""),[reference,setReference]=useState("");
  const [message,setMessage]=useState(""),[receipt,setReceipt]=useState(""),[busy,setBusy]=useState(false);
  async function submit(action:string) {
    setBusy(true);setMessage("");
    try {
      const r=await fetch("/api/retailer/agreement",{method:"POST",headers:{...csrfHeaders(),"Content-Type":"application/json"},
        body:JSON.stringify({invoiceId,balanceVersion:version,amount:Number(amount.replace(/[০-৯]/g,c=>String(c.charCodeAt(0)-2534))),date,reference,action})});
      const data=await r.json();
      if(!r.ok) {setReference("");setMessage(bn?"প্রস্তাবটি গ্রহণ করা যায়নি। বিল দেখুন বা একজনের সাহায্য নিন।":data.error);router.refresh();return;}
      if(data.proposal){setReference(data.proposal);setMessage(bn?`${date} তারিখে ${formatTaka(data.amount)} দেবেন। আপনি কি নিশ্চিত?`:`Confirm ${formatTaka(data.amount)} on ${date}?`);}
      else {setReference("");setReceipt(data.reference??"");setMessage(data.hold?(bn?"আদায়ের অনুরোধ বন্ধ করা হয়েছে।":"Collection paused."):(bn?"প্রতিশ্রুতি সংরক্ষিত হয়েছে।":"Agreement recorded."));router.refresh();}
    }catch{setMessage(bn?"সংযোগ বিচ্ছিন্ন। আবার চেষ্টা করুন।":"Connection interrupted. Please retry.");}
    finally{setBusy(false);}
  }
  return <fieldset className="mt-4 space-y-3" disabled={busy}><legend>{bn?"আমি কীভাবে পরিশোধ করতে পারি":"My repayment proposal"}</legend>
    <label className="block">{bn?"টাকার পরিমাণ":"Whole taka"}<input className={inputCls} inputMode="numeric" value={amount} onChange={e=>{setAmount(e.target.value);setReference("");setMessage("");}}/></label>
    <label className="block">{bn?"পরিশোধের তারিখ":"Payment date"}<DateInput className={inputCls} ariaLabel={bn?"পরিশোধের তারিখ":"Payment date"} value={date} onChange={v=>{setDate(v);setReference("");setMessage("");}}/></label>
    <p role="status">{message}</p>{receipt&&<a className="inline-flex min-h-11 items-center rounded-lg bg-vault-gold px-3 text-sm font-semibold text-black" href={`/receipts/verify?code=${encodeURIComponent(receipt)}`}>{receipt}</a>}
    <button className={goldBtn} onClick={()=>submit(reference?"confirm":"propose")}>{reference?(bn?"হ্যাঁ, নিশ্চিত করছি":"Confirm these terms"):(bn?"প্রস্তাবটি দেখুন":"Review my proposal")}</button>
    {!held&&<div className="flex flex-wrap gap-2"><button className={inputCls} onClick={()=>submit("decline")}>{bn?"এখন দিতে পারব না":"I cannot pay now"}</button>
    <button className={inputCls} onClick={()=>submit("human")}>{bn?"একজনের সাহায্য চাই":"Request human help"}</button></div>}</fieldset>;
}
