"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { csrfHeaders } from "@/lib/csrf-client";
import { inputCls,ghostBtn } from "@/lib/ui";
import { formatTaka } from "@/lib/format";
import { retailerError, retailerStrings } from "@/lib/retailer-i18n";

export default function CapacityLink({bn,members}:{bn:boolean;members:number}){
  const router=useRouter();
  const [token,setToken]=useState(""),[issued,setIssued]=useState(""),[cap,setCap]=useState<number|null>(null),[busy,setBusy]=useState(false),[msg,setMsg]=useState("");
  async function act(action:string){
    setBusy(true);
    try{
      const res=await fetch("/api/retailer/capacity-link",{method:"POST",headers:{...csrfHeaders(),"Content-Type":"application/json"},
        body:JSON.stringify({action,token,expectedCap:cap,reason:action==="unlink"?"Retailer requested separate capacity":"Retailer requested a shared weekly planning limit"})});
      const data=await res.json();
      if(!res.ok){setMsg(retailerError(retailerStrings(bn?"bn":"en"),data.error,bn?"অনুরোধটি সম্পন্ন হয়নি। কোড ও সীমা আবার দেখুন।":"That did not work. Check the code and limit, then try again."));setCap(null);return;}
      if(action==="invite"){setIssued(data.token);setMsg(bn?"কোডটি ১৫ মিনিট কার্যকর।":"Invitation expires in 15 minutes.");}
      else if(action==="inspect"){setCap(data.weeklyCap);setMsg(bn?"যোগ করলে এই সীমা দুই পক্ষের প্রতিশ্রুতিতে প্রযোজ্য হবে।":"Joining shares this limit across both relationships.");}
      else{setIssued("");setToken("");setCap(null);setMsg(bn?"সীমার পরিধি সংশোধিত হয়েছে।":"Capacity scope updated.");router.refresh();}
    }catch{setMsg(bn?"সংযোগ বিচ্ছিন্ন। আবার চেষ্টা করুন।":"Connection interrupted. Try again.");}finally{setBusy(false);}
  }
  return <details className="mt-4 border-t border-hairline text-sm"><summary className="flex min-h-12 cursor-pointer items-center font-semibold text-vault-gold">{bn?"কার সঙ্গে সীমা ভাগ করবেন":"Manage capacity sharing"} ({members})</summary>
    <p className="mb-3 leading-relaxed text-vault-muted">{bn?"শুধু আপনার একই ব্যবসার অন্য পরিবেশকের লিংকে এই কোড দিন। এটি কলের অনুমতি দেয় না।":"Use this code only in your own business’s other distributor link. Call permission is separate."}</p>
    <fieldset disabled={busy} className="space-y-3"><button type="button" className={ghostBtn+" min-h-12 w-full"} onClick={()=>act("invite")}>{bn?"১৫ মিনিটের কোড তৈরি":"Create 15-minute invitation"}</button>
    {issued && <output className="block select-all break-all rounded-lg bg-[#f7f9f8] p-3 font-mono">{issued}</output>}
    <label className="block font-medium">{bn?"আমন্ত্রণ কোড":"Invitation code"}<input className={inputCls+" mt-1 min-h-12"} value={token} onChange={e=>{setToken(e.target.value);setCap(null);}}/></label>
    <button type="button" className={ghostBtn+" min-h-12 w-full"} onClick={()=>act(cap===null?"inspect":"accept")}>{cap===null?(bn?"সীমা দেখুন":"Review limit"):(bn?"এই যৌথ সীমা গ্রহণ করুন ":"Accept shared limit ")+formatTaka(cap)}</button>
    {members>1 && <button type="button" className={ghostBtn+" min-h-12 w-full"} onClick={()=>act("unlink")}>{bn?"ভুল সংযোগ সরান":"Remove this relationship from shared capacity"}</button>}</fieldset><p role="status" className={msg?"mt-2 font-medium":""}>{msg}</p></details>;
}
