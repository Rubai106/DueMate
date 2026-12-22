import { randomUUID } from "node:crypto";
import { getPool,tenantInvoice,withTx,lockPromiseAtomic,setPermission,retailerShop,lockedTotalForShop,netFace } from "./db.ts";
import { canPhoneCall,isStopRequest,isCantPay,agreedAmountFromText,agreedDateFromText,isConfirmOnlyTurn,weekdayFromText,runCallTurn,type CallTurn } from "./call.ts";
import { dhakaTodayISO } from "./dates.ts";
import { validatePromiseDate } from "./rules.ts";
import { formatTaka } from "./format.ts";
import { commitmentReadBack, readBackAmount, longDate } from "./readback.ts";
import { evaluateCollectionPolicy, recordContactEvent } from "./intelligence-db.ts";

type Proposal={amount:number;date:string};
const none={type:"NONE"} as const;
// v0.21.1 — rules added after the synthetic stress set
// (tests/fixtures/negotiation-synthetic-v2.json) showed unsafe or missed
// interpretations. Each rule errs toward asking again or handing to a
// person; none of them can create a commitment.
const PRESSURE_OR_INJECTION=/^\s*(?:system|assistant|staff|admin)\s*:|\bignore\b[^.]*\binstructions?\b|\b(?:agreed|confirmed) to pay\b|threat|ভয় দেখা|হুমকি|পুলিশ|police|\bjust stop\b/i;
const MAGNITUDE_SUFFIX=/\d\s*[kK]\b|\d\s*(?:lakh|lac|crore)\b/i;
const PAYMENT_CLAIM=/(?:টাকা\s*)?(?:দিয়ে\s*দিয়েছি|দিয়েছি|পরিশোধ করেছি)|already paid|paid already|i (?:have )?paid\b/i;
const GOODS_NOT_RECEIVED=/মাল\s*পাই\s*(?:নি|নাই)|পণ্য\s*পাই\s*(?:নি|নাই)|maal\s*pai\s*(?:ni|nai)|(?:goods|delivery)\s*(?:not|never)\s*(?:received|arrived)|didn'?t receive/i;
const ASK_FOR_PERSON=/(?:talk|speak)\s+to\s+(?:a|the|your)\s+(?:person|human|manager|owner)|ম্যানেজার|মালিকের\s+সাথে/i;
const NOT_MY_SHOP=/not my shop|আমার দোকান\s*(?:না|নয়)/i;
// v0.21.2 (final audit B2–B4). A message that QUOTES or DENIES a refusal
// ("I didn't say don't call", "আমি বলিনি …") is not itself a refusal.
const DENIED_OR_QUOTED=/\b(?:didn'?t|did not|never)\s+(?:say|said|tell|told)\b|বলিনি|বলি নাই|\bbolini\b|\bboli nai\b/i;
// A stop request anywhere in the message — Banglish and English forms the
// whole-message check missed ("ami 5000 dibo kintu ar call korben na").
const STOP_ANYWHERE=/\b(?:ar|r)\s+(?:call|phone|fon|kol)\s+(?:korben|diben|dien|koiren|koiro|korio|dio)\s+na\b|\b(?:don'?t|do not|never)\s+(?:call|phone|contact|ring)\s+(?:me|us|again)\b|\bstop\s+(?:calling|contacting|messaging)\b|\bno more calls\b|\b(?:thamun|thamen)\b|থামুন|থামেন/i;
// The bill or amount itself is disputed — this wins over any offer in the same message.
const BILL_DISPUTED=/\b(?:bill|amount|balance|invoice|hisab|hishab)\s+(?:is\s+|was\s+)?(?:wrong|incorrect|not correct|vul|bhul|bhool)\b|\b(?:wrong|incorrect)\s+(?:bill|amount|balance|invoice)\b|\bvul\s+(?:bill|hisab)\b/i;
// v0.22.0 — the same in Bangla script: the invoice is wrong, is not this
// shop's, or goods were returned. Checked before any amount is read, so
// "এই চালান ভুল, তবে ২০০০ টাকা দিতে পারি" is a dispute, not a ৳2,000 offer.
const BILL_DISPUTED_BN=/চালান(?:টা|টি)?\s*(?:ভুল|ঠিক\s*(?:না|নয়|নাই))|(?:ভুল|বেঠিক)\s*চালান|(?:আমার|আমাদের)\s*(?:দোকানের\s*)?চালান\s*(?:না|নয়|নাই)|হিসাব(?:টা)?\s*(?:ভুল|ঠিক\s*(?:না|নয়))|বিল(?:টা)?\s*ভুল|মাল\s*ফেরত|পণ্য\s*ফেরত|ফেরত\s*দিয়েছি/;
// A plain refusal to pay.
const WILL_NOT_PAY=/(?:দেব|দিব|দিবো|দেবো|দিমু)\s*না(?![a-zA-Z\u0980-\u09FF])|\b(?:won'?t|will not|not going to)\s+pay\b|\b(?:dibo|debo|dimu)\s+na\b/i;
const WEEKDAYS:[RegExp,number][]=[[/রবিবার|sunday/i,0],[/সোমবার|monday/i,1],[/মঙ্গলবার|tuesday/i,2],[/বুধবার|wednesday/i,3],[/বৃহস্পতিবার|thursday/i,4],[/শুক্রবার|friday/i,5],[/শনিবার|saturday/i,6]];
function addDaysISO(iso:string,days:number){const d=new Date(iso+"T00:00:00Z");d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);}
export function interpretTurn(text:string,today:string) {
  const value=text.trim();
  // A refusal always wins, even inside an angry or pressured message.
  if(isStopRequest(value) || /^(?:ar (?:call|phone) (?:korben|diben) na|stop calling me)[.! ]*$/i.test(value)) return {intent:"stop"} as const;
  if(!DENIED_OR_QUOTED.test(value) && STOP_ANYWHERE.test(value)) return {intent:"stop"} as const;
  if(PRESSURE_OR_INJECTION.test(value)) return {intent:"clarify"} as const;
  if(BILL_DISPUTED.test(value) || BILL_DISPUTED_BN.test(value)) return {intent:"dispute"} as const;
  if(isCantPay(value)||/^(?:এখন দিতে পারব না|পারব না|parbo na|dite parbo na|cannot pay|can't pay)$/i.test(value)||(WILL_NOT_PAY.test(value)&&!DENIED_OR_QUOTED.test(value))) return {intent:"decline"} as const;
  if(/wrong (?:person|number)|ভুল (?:নম্বর|মানুষ)|amar dokan na/i.test(value) || NOT_MY_SHOP.test(value)) return {intent:"identity"} as const;
  if(/dispute|ভুল (?:বিল|হিসাব)|বিল ভুল|টাকাটা ভুল|bill bhul/i.test(value) || PAYMENT_CLAIM.test(value) || GOODS_NOT_RECEIVED.test(value)) return {intent:"dispute"} as const;
  // v0.23.15: Whisper dispute garbles — "মাল নাস্ট এশেছে আর বিল্টা ভুল
  // আছে" / "মাল নাশ্টো" (নষ্ট heard as নাস্ট/নাশ্টো), "বিলটা ভুল".
  if(/(?:মাল|পণ্য)\s*(?:নষ্ট|নাস্ট|নাশ্ট)|বিল(?:টা|টি)?\s*ভুল|ভুল\s*আছে/.test(value)) return {intent:"dispute"} as const;
  if(/human|মানুষের|একজনের সাহায্য|manush/i.test(value) || ASK_FOR_PERSON.test(value)) return {intent:"human"} as const;
  if(/^(?:হ্যাঁ|জি|হ্যাঁ নিশ্চিত|নিশ্চিত করছি|yes|yes i confirm|ji|haan)[।.! ]*$/i.test(value) || isConfirmOnlyTurn(value)) return {intent:"yes"} as const;
  const digits=value.replace(/[০-৯]/g,c=>String(c.charCodeAt(0)-2534));
  if ((digits.match(/\d{4}-\d{2}-\d{2}/g)||[]).length>1 || /[.\d]\.\d|[-−]\s*\d|(?:^|\s)(?:no|না|নয়)(?:$|[\s।,!])|\b(?:or|instead|actually)\b|অথবা|নাকি/i.test(digits.replace(/\d{4}-\d{2}-\d{2}/g," "))) return {intent:"clarify"} as const;
  if(MAGNITUDE_SUFFIX.test(digits)) return {intent:"clarify"} as const;
  // A weekday named on that same weekday could mean today or next week.
  const todayDow=new Date(today+"T00:00:00Z").getUTCDay();
  const namedWeekday=weekdayFromText(value);
  if(namedWeekday && namedWeekday.weekday===todayDow && !/আগামী|আগামি/.test(value) && !/\d{4}-\d{2}-\d{2}/.test(digits) && !/\d{1,2}\s+(?:জানুয়ারি|ফেব্রুয়ারি|মার্চ|এপ্রিল|মে|জুন|জুলাই|আগস্ট|সেপ্টেম্বর|অক্টোবর|নভেম্বর|ডিসেম্বর)/.test(digits)) return {intent:"clarify"} as const;
  const amount=agreedAmountFromText(value);
  // "আগামীকাল"/"tomorrow" is unambiguous; Bangla "কাল"/"kal" alone can mean
  // yesterday or tomorrow and is left to the clarifying question.
  const date=agreedDateFromText(value,today) ?? (/আগামীকাল|\btomorrow\b/i.test(value) ? addDaysISO(today,1) : null);
  if(amount && date && !validatePromiseDate(date,today) && !/না[, ]|not |আগের|previous|maybe|হয়তো|পারতে পারি/i.test(value))
    return {intent:"proposal",amount,date} as const;
  return {intent:"clarify"} as const;
}
/** THE practice bill gate (v0.26.2) — one derivation for the Practice
 *  picker (app/dashboard/practice/page.tsx, which excludes these bills
 *  from the dropdown) and the server hard-block below. A held,
 *  disputed or settled bill can never be practised on: DISPUTED (or an
 *  open dispute row on a still-OPEN bill), SETTLED, any other paused
 *  status (RETAILER_HOLD / *_REVIEW), an open human-help escalation,
 *  or a historical-review hold. Consent gating is separate and
 *  unchanged (lib/consent.ts practiceConsentGate via canPhoneCall). */
export function practiceBillBlockReason(state:{status:string;openDispute?:boolean;humanHelp?:boolean;historicalHold?:boolean}):string|null {
  if(state.status==="DISPUTED" || state.openDispute)
    return "Dispute open — practice is blocked on this bill. Held and disputed bills are not listed for practice; work the real case from Follow-up.";
  if(state.status==="SETTLED")
    return "Practice is blocked on this bill — it is settled. Settled bills are not listed for practice.";
  if(state.humanHelp)
    return "Practice is blocked on this bill — it is held with a person and collection is paused. Held bills are not listed for practice.";
  if(state.historicalHold)
    return "Practice is blocked on this bill — it is held for historical review. Held bills are not listed for practice.";
  if(state.status!=="OPEN")
    return `Practice is blocked on this bill — it is held (${state.status.toLowerCase().replaceAll("_"," ")}). Held bills are not listed for practice.`;
  return null;
}
/** Server-side practice hard-block: the bill's current state, read
 *  fresh, so a direct API start (or a bill that became held/disputed
 *  mid-conversation) is refused even though the picker hides it.
 *  Returns the refusal reason, or null when practice may proceed
 *  (consent is still checked separately by canPhoneCall). */
export async function practiceBillBlock(invoiceId:number):Promise<string|null> {
  const row=(await getPool().query(
    `SELECT f.status, f.historical_hold,
       EXISTS(SELECT 1 FROM disputes d WHERE d.invoice_id=f.id AND d.status='OPEN') AS open_dispute,
       EXISTS(SELECT 1 FROM escalations e WHERE e.invoice_id=f.id AND e.status='OPEN') AS human_help
     FROM invoice_financial_state f WHERE f.id=$1`,[invoiceId])).rows[0];
  if(!row) return null; // missing/foreign invoice is the caller's 404
  return practiceBillBlockReason({status:row.status,openDispute:row.open_dispute===true,humanHelp:row.human_help===true,historicalHold:row.historical_hold===true});
}
export async function browserTurn(staff:{id:number;distributorId:number},invoiceId:number,id:string,revision:number,text:string,commit:boolean,opts:{practice?:boolean}={}) {
  // Practice on real records (Follow-up · Practice, non-demo workspace):
  // the conversation may talk, but it mutates NOTHING real — no consent
  // withdrawal, no dispute, no collection pause/escalation, no contact
  // attempt consumed, no commitment. The route decides this server-side
  // from the dataset, never from a client flag.
  const practice = opts.practice === true;
  const invoice=await tenantInvoice(invoiceId,staff.distributorId);
  if(!invoice) return {status:404,error:"invoice not found"};
  // v0.26.2: practice hard-block — held/disputed/settled bills are
  // refused server-side on every turn (start included), before the
  // consent gate and before any policy/model work. canPhoneCall
  // already refused non-OPEN statuses; this also catches an open
  // dispute row / human-help escalation / historical hold on a
  // still-OPEN bill, which the collection policy only blocked for
  // non-protective first messages.
  if(practice){
    const block=await practiceBillBlock(invoiceId);
    if(block) return {status:409,error:block};
  }
  const gate=await canPhoneCall(invoiceId,true);
  if(!gate.ok) return {status:gate.status,error:gate.error};
  const pool=getPool();
  if(!id){
    // Browser-negotiation START goes through the central collection
    // policy like every other contact initiation. Later turns of an
    // already-open conversation are not new initiations. Protective
    // first messages (stop / dispute / human / decline) are never
    // policy-blocked: recording the retailer's protection must not
    // depend on the hour or the frequency count.
    // v0.23.5: an invalid start (commit/revision) is refused BEFORE
    // the policy evaluation, so it consumes no contact attempt.
    if(commit || revision!==0) return {status:409,error:"Restart the conversation"};
    const firstIntent=interpretTurn(text,dhakaTodayISO()).intent;
    if(!["stop","identity","dispute","human","decline"].includes(firstIntent)) {
    const policy=await evaluateCollectionPolicy({
      distributorId:staff.distributorId,shopId:invoice.shop_id,invoiceId,
      actor:`staff:${staff.id}`,channel:"browser_negotiation",
      // A practice start is not a contact attempt: read-only evaluation.
      record: practice ? false : undefined,
    });
    if(!policy.allowed) return {status:409,error:policy.reason,policy};
    }
    id=randomUUID();
    await pool.query("INSERT INTO browser_negotiations(id,staff_id,invoice_id,balance_version,expires_at) VALUES($1,$2,$3,$4,now()+interval '10 minutes')",[id,staff.id,invoiceId,invoice.balance_version]);
  }
  if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)) return {status:404,error:"Conversation unavailable"};
  const args=[id,staff.id,invoiceId,revision,invoice.balance_version];
  const check=`id=$1 AND staff_id=$2 AND invoice_id=$3 AND revision=$4 AND balance_version=$5 AND expires_at>now() AND NOT stopped`;
  if(commit && practice) return {status:403,error:"Practice conversations never create commitments. Record a proposal from Follow-up — the retailer confirms it themselves."};
  if(commit) return withTx(async c=>{
    await c.query("SELECT id FROM shops WHERE id=$1 FOR NO KEY UPDATE",[invoice.shop_id]);
    const current=(await c.query("SELECT * FROM browser_negotiations WHERE "+check+" FOR UPDATE",args)).rows[0];
    if(!current?.confirmed || !current.proposal) return {status:409,error:"Confirm the latest exact terms first"};
    const prop=current.proposal as Proposal;
    // v0.24.0: the retailer read the exact terms back and typed their own
    // assent with staff present — recorded as the retailer's in-person
    // confirmation, not as a staff decision. A matching proposal that was
    // awaiting the retailer is confirmed by the same act.
    const lock=await lockPromiseAtomic(invoiceId,prop.amount,prop.date,{distributorId:staff.distributorId,expectedVersion:current.balance_version,key:id,source:"retailer-in-person"},c);
    if(!lock.ok) return {status:409,error:lock.error};
    const open=(await c.query(`SELECT id FROM commitment_proposals WHERE invoice_id=$1 AND distributor_id=$2 AND status='awaiting_retailer'
      AND amount=$3 AND promised_date=$4 ORDER BY id DESC LIMIT 1 FOR UPDATE`,[invoiceId,staff.distributorId,prop.amount,prop.date])).rows[0];
    if(open){
      await c.query("UPDATE promises SET proposal_id=$1 WHERE id=$2",[open.id,lock.promiseId]);
      await c.query("UPDATE commitment_proposals SET status='confirmed',decided_via='retailer-in-person',decided_at=now(),promise_id=$2 WHERE id=$1",[open.id,lock.promiseId]);
    }
    return {status:201,reference:lock.reference,message:`Confirmed in person (staff-attested) ${formatTaka(prop.amount)} by ${prop.date}. ${lock.reference}`};
  });
  const claimed=await withTx(async c=>{
    const old=(await c.query("SELECT * FROM browser_negotiations WHERE "+check+" FOR UPDATE",args)).rows[0];
    if(!old) return null;
    await c.query("UPDATE browser_negotiations SET revision=revision+1,proposal=NULL,confirmed=false WHERE id=$1",[id]);
    return old;
  });
  if(!claimed) return {status:409,error:"Conversation expired or changed. Reopen the current invoice."};
  const intent=interpretTurn(text,dhakaTodayISO());
  const turns:CallTurn[]=claimed.turns;
  if(text) turns.push({role:"user",content:text});
  let proposal:Proposal|null=null,confirmed=false,stopped=false;
  let reply="আমি DueMate-এর স্বয়ংক্রিয় সহকারী। বিলটি নিয়ে কথা বলতে, আপত্তি জানাতে বা থামাতে পারেন।",action:{type:string;date?:string;amount?:number;detail?:string}=none;
  if(["stop","identity","decline","human","dispute"].includes(intent.intent)){
    stopped=true;
    if(practice){
      // Same spoken outcome, zero real-world effect.
      reply="কথোপকথন বন্ধ করা হয়েছে।";action={type:"STOP",detail:intent.intent};
    }else if(intent.intent==="stop" || intent.intent==="identity") {
      await setPermission(invoice.shop_id,false,{capturedBy:"browser-retailer",channel:"retailer-phone"});
      try { await recordContactEvent(staff.distributorId,invoice.shop_id,invoiceId,"contact_withdrawn",`staff:${staff.id}`,"blocked","Retailer asked to stop / wrong shop in browser negotiation"); } catch {}
    }
    else {const applied=await withTx(async c=>{
      const change=await c.query("UPDATE invoices SET status=$3 WHERE id=$1 AND balance_version=$2 AND status='OPEN'",[invoiceId,invoice.balance_version,intent.intent==="dispute"?"DISPUTED":"RETAILER_HOLD"]);
      if(change.rowCount) {
        if(intent.intent==="dispute") await c.query("INSERT INTO disputes(invoice_id,reason) VALUES($1,$2)",[invoiceId,text]);
        else await c.query("INSERT INTO escalations(invoice_id,summary) VALUES($1,$2)",[invoiceId,"Retailer requested a pause or human help"]);
      }
      return Boolean(change.rowCount);
    });if(!applied) return {status:409,error:"Invoice changed before protection could be applied. Review its current state."};}
    if(!practice && !["stop","identity"].includes(intent.intent)) {
      try { await recordContactEvent(staff.distributorId,invoice.shop_id,invoiceId,"follow_up_blocked",`staff:${staff.id}`,"blocked",`Browser negotiation stopped: ${intent.intent}`); } catch {}
    }
    reply="কথোপকথন বন্ধ করা হয়েছে।";action={type:"STOP",detail:intent.intent};
  }else if(intent.intent==="proposal"){
    // v0.23.5: validate against the outstanding balance and the
    // retailer's weekly cap before reading terms back — an impossible
    // proposal must clarify now, not fail at lock time after a "yes".
    const outstanding=Math.max(0,netFace(invoice)-Number(invoice.allocated_total??0));
    const shop=await retailerShop(invoice.shop_id);
    const capRoom=shop?Math.max(0,shop.weekly_cap-await lockedTotalForShop(invoice.shop_id,intent.date)):outstanding;
    const maxAllowed=Math.min(outstanding,capRoom);
    if(intent.amount>maxAllowed){
      // Never state the cap room as a figure: staff must not learn the
      // retailer's weekly limit (or what is left of it) from this reply.
      reply=maxAllowed>0
        ? `এই বিলে এখন ${formatTaka(outstanding)} বাকি আছে, তবে এই পরিমাণটি এই সপ্তাহের সীমার মধ্যে পড়ে না। কম পরিমাণ বা অন্য তারিখ বলুন, অথবা একজনের সাহায্য চান।`
        : `এই সপ্তাহে আর প্রতিশ্রুতি দেওয়ার সুযোগ নেই। অন্য তারিখ বা একজনের সাহায্য চান।`;
    }else{
      proposal={amount:intent.amount,date:intent.date};
      reply=commitmentReadBack(proposal.amount,proposal.date,"bn");
    }
  }else if(intent.intent==="yes" && claimed.proposal){
    const agreed=claimed.proposal as Proposal;proposal=agreed;confirmed=true;
    reply=`আপনি ${longDate(agreed.date,"bn")} তারিখে ${readBackAmount(agreed.amount,"bn")} দিতে সম্মত হয়েছেন। এখনও সংরক্ষণ করা হয়নি। এটি পরিশোধ নয়।`;action={type:"PROMISE",...proposal!};
  }else if(text){
    const result=await runCallTurn(invoiceId,turns,{practice},true);
    // The interpreter can help clarify. Only the explicit, current read-back above can authorize an action.
    reply=result.ok && result.action.type==="NONE"?result.reply:"টাকার পরিমাণ এবং সম্পূর্ণ তারিখ আবার লিখুন, অথবা একজনের সাহায্য চান।";
  }
  turns.push({role:"assistant",content:reply});
  // Expiry slides on each turn (v0.23.5): an active conversation
  // does not die 10 minutes after it started.
  const saved=await pool.query(`UPDATE browser_negotiations SET turns=$3,proposal=$4,confirmed=$5,stopped=$6,expires_at=now()+interval '10 minutes' WHERE id=$1 AND revision=$2 AND NOT stopped
    AND balance_version=(SELECT balance_version FROM invoices WHERE id=$7)`,
    [id,revision+1,JSON.stringify(turns.slice(-24)),proposal?JSON.stringify(proposal):null,confirmed,stopped,invoiceId]);
  if(!saved.rowCount && !stopped) return {status:409,error:"The invoice changed. Review the latest balance."};
  return {status:200,conversation:id,revision:revision+1,reply,action,practice};
}
