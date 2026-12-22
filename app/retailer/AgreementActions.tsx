"use client";
import { commitmentReadBack, commitmentRecorded } from "@/lib/readback";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { csrfHeaders } from "@/lib/csrf-client";
import { inputCls, goldBtn } from "@/lib/ui";
import { formatTaka, parseTakaInput } from "@/lib/format";
import DateInput from "../DateInput";
import { retailerError, retailerStrings } from "@/lib/retailer-i18n";

export function AgreementActions({invoiceId,version,bn,held,bill,remaining}:{bill:string;remaining:number;invoiceId:number;version:number;bn:boolean;held:boolean}) {
  const router=useRouter();
  const [amount,setAmount]=useState(""),[date,setDate]=useState(""),[reference,setReference]=useState("");
  const [message,setMessage]=useState(""),[receipt,setReceipt]=useState(""),[busy,setBusy]=useState(false);
  // v0.27.2 (P3): once terms are confirmed the form closes — it used
  // to keep offering "Confirm these terms" / a fresh proposal with
  // the just-confirmed terms still in reach. Changing terms is an
  // explicit tap, never the leftover state.
  const [done,setDone]=useState(false);
  async function submit(action:string) {
    if(action==="propose" && !/^[0-9০-৯]+$/.test(amount.trim())){
      setMessage(bn?"শুধু পূর্ণ সংখ্যায় টাকা লিখুন।":"Use whole taka in digits only.");
      return;
    }
    if(action==="propose"){
      const proposed=parseTakaInput(amount);
      if(proposed>remaining){
        setMessage(bn?`এই বিলে এখন ${formatTaka(remaining)} বাকি আছে — এর বেশি প্রস্তাব দেওয়া যাবে না। ${formatTaka(remaining)} বা তার কম লিখুন।`
          :`This bill still owes ${formatTaka(remaining)} — a proposal cannot be more than that. Enter ${formatTaka(remaining)} or less.`);
        return;
      }
      const parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Dhaka",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
      const get=(t:string)=>parts.find(x=>x.type===t)?.value??"";
      const today=`${get("year")}-${get("month")}-${get("day")}`;
      if(!date){setMessage(bn?"পরিশোধের তারিখ বেছে নিন।":"Choose the payment date.");return;}
      if(date<today){
        setMessage(bn?`এই তারিখ (${date}) পেরিয়ে গেছে। আজ (${today}) বা পরের কোনো তারিখ বেছে নিন।`
          :`That date (${date}) is in the past. Choose today (${today}) or a later date.`);
        return;
      }
    }
    setBusy(true);setMessage("");
    try {
      const r=await fetch("/api/retailer/agreement",{method:"POST",headers:{...csrfHeaders(),"Content-Type":"application/json"},
        body:JSON.stringify({invoiceId,balanceVersion:version,amount:parseTakaInput(amount),date,reference,action})});
      const data=await r.json();
      if(!r.ok) {setReference("");setMessage(retailerError(retailerStrings(bn?"bn":"en"),data.error,bn?"প্রস্তাবটি গ্রহণ করা যায়নি। বিল দেখুন বা একজনের সাহায্য নিন।":"That proposal could not be accepted. Check the bill or ask for help."));router.refresh();return;}
      // v0.21.2: one read-back for every commitment path (lib/readback.ts) —
      // written-out date with weekday, and "a promise is not a payment".
      if(data.proposal){setReference(data.proposal);setMessage(commitmentReadBack(data.amount,data.date??date,bn?"bn":"en"));}
      else {setReference("");setReceipt(data.reference??"");setAmount("");setDate("");if(action==="confirm")setDone(true);setMessage(data.hold?(bn?"আদায়ের অনুরোধ বন্ধ করা হয়েছে। একজন মানুষ যোগাযোগ না করা পর্যন্ত টাকা চাওয়া হবে না।":"Collection paused. Nobody will ask for payment until a person follows up."):(data.amount&&data.date?commitmentRecorded(data.amount,data.date,bn?"bn":"en"):(bn?"প্রতিশ্রুতি সংরক্ষিত হয়েছে।":"Agreement recorded.")));router.refresh();}
    }catch{setMessage(bn?"সংযোগ বিচ্ছিন্ন। আবার চেষ্টা করুন।":"Connection interrupted. Please retry.");}
    finally{setBusy(false);}
  }
  if(done) return <div className="mt-4 space-y-3">
    <p role="status" className="font-semibold text-accent">✓ {message}</p>
    {receipt&&<p><a className="inline-flex min-h-11 items-center rounded-lg bg-vault-gold px-3 text-sm font-semibold text-white" href={`/receipts/verify?code=${encodeURIComponent(receipt)}`}>{receipt}</a></p>}
    <button type="button" className={goldBtn} onClick={()=>{setDone(false);setReceipt("");setMessage("");}}>{bn?"শর্ত বদলাতে চাই":"I want to change the terms"}</button>
  </div>;
  return <fieldset className="mt-4 space-y-3" disabled={busy}><legend>{bn?"আমি কীভাবে পরিশোধ করতে পারি":"My repayment proposal"}</legend>
    <label className="block">{bn?"টাকার পরিমাণ":"Whole taka"}<input className={inputCls} inputMode="numeric" value={amount} onChange={e=>{setAmount(e.target.value);setReference("");setMessage("");}}/></label>
    <label className="block">{bn?"পরিশোধের তারিখ":"Payment date"}<DateInput className={inputCls} ariaLabel={bn?"পরিশোধের তারিখ":"Payment date"} value={date} onChange={v=>{setDate(v);setReference("");setMessage("");}}/></label>
    {reference && <div className="rounded-lg border border-hairline p-3">
      <b>{bn?"নিশ্চিত করার আগে মিলিয়ে নিন":"Check before confirming"}</b>
      <p>{bill} · {bn?"এখন বাকি":"Still owed"} {formatTaka(remaining)}</p>
      <p>{bn?"পরিমাণ বা তারিখ বদলাতে উপরে লিখুন। এতে টাকা কাটা হবে না।":"Edit above to change the terms. No money will move."}</p>
      {held && <p>{bn?"নিশ্চিত করলে এই বিলের বিরতি শেষ হবে।":"Confirming will reopen this paused bill."}</p>}
    </div>}
    <p role="status">{message}</p>
    <div className="flex flex-wrap items-center gap-3">
    {receipt&&<a className="inline-flex min-h-11 items-center rounded-lg bg-vault-gold px-3 text-sm font-semibold text-white" href={`/receipts/verify?code=${encodeURIComponent(receipt)}`}>{receipt}</a>}
    <button className={goldBtn} onClick={()=>submit(reference?"confirm":"propose")}>{reference?(bn?"হ্যাঁ, নিশ্চিত করছি":"Confirm these terms"):(bn?"প্রস্তাবটি দেখুন":"Review my proposal")}</button>
    </div>
    {!held&&<div className="flex flex-wrap gap-2"><button className={inputCls} onClick={()=>submit("decline")}>{bn?"এখন দিতে পারব না":"I cannot pay now"}</button>
    <button className={inputCls} onClick={()=>submit("human")}>{bn?"একজনের সাহায্য চাই":"Request human help"}</button></div>}</fieldset>;
}
