import type { PoolClient } from "pg";
import { isUsableBDPhone } from "./phones.ts";
import { getPool, withTx, openDispute, setPermission, DISPUTE_CATEGORIES, type DisputeCategory, type VisitOutcome } from "./db.ts";
import { formatTaka } from "./format.ts";
import { validatePromiseDate } from "./rules.ts";
import { recordContact, evaluateCollectionPolicy } from "./intelligence-db.ts";
import { recordProposal } from "./commitments.ts";
import { NO_CONTACT_SQL, hasCallConsent, consentKind, type ConsentRecord } from "./consent.ts";

export async function latestReviews(tenant:number, ids:number[]) {
  const {rows} = await getPool().query(`SELECT DISTINCT ON(invoice_id) invoice_id,result,
    review_on::text AS date, (created_at AT TIME ZONE 'Asia/Dhaka')::date::text AS recorded
    FROM follow_up_reviews WHERE distributor_id=$1 AND invoice_id=ANY($2::int[])
    ORDER BY invoice_id,id DESC`, [tenant,ids]);
  return new Map(rows.map(r=>[Number(r.invoice_id),{result:String(r.result),date:r.date as string|null,recorded:String(r.recorded)}]));
}

// v0.24.0 — Call Companion outcomes. A staff observation cannot grant
// consent, dial, allocate money or lock terms. Account-specific outcomes
// require that the staff member first verified who they were talking to
// (checked here and by the follow_up_identity_first constraint).
export const FOLLOW_UP_OUTCOMES = {
  missed: "No answer",
  callback: "Callback requested",
  unavailable: "Retailer unavailable",
  identity_failed: "Identity not verified — nothing disclosed",
  discussed: "Terms discussed — nothing proposed",
  proposed: "Retailer proposed an amount and date",
  accepted: "Retailer said yes to specific terms — awaiting their confirmation",
  dispute: "Dispute raised",
  payment_reported: "Payment reported — not yet verified",
  help: "Help requested — collection paused",
  contact_changed: "Contact preference changed",
  declined: "Follow-up declined",
  stop: "Stop contact for this shop",
} as const;
export type FollowUpOutcome = keyof typeof FOLLOW_UP_OUTCOMES;
/** Outcomes that disclose or discuss the account: identity must be verified. */
export const NEEDS_IDENTITY: FollowUpOutcome[] = ["discussed", "proposed", "accepted", "dispute", "payment_reported"];
/** Labels for rows written before v0.24.0. */
export const LEGACY_OUTCOME_LABEL: Record<string, string> = { proposal: "Terms discussed (entry before v0.24 — not a proposal)" };
export const outcomeLabel = (r: string) => (FOLLOW_UP_OUTCOMES as Record<string, string>)[r] ?? LEGACY_OUTCOME_LABEL[r] ?? r;

/** Follow-up result -> field-visit outcome (Routes read side:
 * OUTCOME_LABEL in app/RoutesPanel.tsx). "discussed" (talked, no
 * amount or date) is its own outcome — it used to fall through to
 * "other", so Routes showed "Other" for a real conversation. */
export function visitOutcomeForResult(result: string): VisitOutcome {
  return result === "proposed" || result === "accepted" ? "proposed_date"
    : result === "payment_reported" ? "payment_reported"
    : result === "dispute" ? "disputed"
    : result === "discussed" ? "discussed"
    : result === "unavailable" || result === "missed" ? "not_available"
    : result === "declined" || result === "stop" ? "refused" : "other";
}

// Legacy payloads (no channel) carry no identity record, so they may
// only report outcomes that neither discuss the account nor open a
// case. "proposal" and "dispute" discuss the account: they must come
// through the modern payload with channel + verified identity.
const LEGACY_RESULTS = ["missed","callback","help","stop"];

/** Set by lib/ai-call/calls.ts only, never from a request body. The call
 *  passed the contact policy when it was dialled and was counted then, so the
 *  policy is read as of that moment and the contact is not counted twice.
 *  onSaved runs in the same transaction: the call and its result agree. */
export interface AiCallSource { who:string; at:Date; onSaved:(c:PoolClient, proposalId:number|null)=>Promise<void> }

export async function saveReview(tenant:number, actor:number, raw:unknown, ai?:AiCallSource) {
  const b = raw as Record<string,unknown> | null;
  const bad = (error:string,status=400)=>({error,status});
  const modern = typeof b?.channel === "string";
  if (!b || ![b.invoiceId,b.version].every(n=>typeof n==="number" && Number.isInteger(n) && n>0 && n<=2147483647)
    || typeof b.key!=="string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(b.key)
    || typeof b.result!=="string" || !(modern ? b.result in FOLLOW_UP_OUTCOMES : LEGACY_RESULTS.includes(b.result)))
    return bad("Choose an invoice and an outcome.");
  const {invoiceId,version,key}=b as {invoiceId:number;version:number;key:string};
  const result=b.result as string;
  const channel = modern ? String(b.channel) : null;
  if (channel && !["phone","in_person","visit"].includes(channel)) return bad("Say how you spoke with the retailer.");
  const identity = modern ? (typeof b.identity==="string" ? b.identity : null) : null;
  if (modern && (!identity || !["verified","not_verified","wrong_party"].includes(identity)))
    return bad("Record whether you confirmed who you were speaking with.");
  if (modern && NEEDS_IDENTITY.includes(result as FollowUpOutcome) && identity!=="verified")
    return bad("Confirm the person's identity before discussing the account. Record “Identity not verified” instead.");
  if (modern && result==="identity_failed" && identity==="verified") return bad("Identity was verified — choose what happened next.");
  const category = result==="dispute" ? b.category as DisputeCategory : null;
  const detail = result==="dispute" && typeof b.detail==="string" ? b.detail.trim() : null;
  const date = ["callback","missed"].includes(result) || (modern && ["unavailable","declined"].includes(result) && b.date) ? b.date : null;
  const note = modern && typeof b.note==="string" ? b.note.trim().slice(0,300) : null;
  const amount = ["proposed","accepted","payment_reported"].includes(result) || (result==="dispute" && b.amount) ? Number(b.amount) : null;
  if(result==="dispute" && (!category || !DISPUTE_CATEGORIES.includes(category) || !detail ||
    detail.length<4 || detail.length>300 || detail.includes("\0"))) return bad("Choose a dispute type and describe the issue in 4–300 characters.");
  if(date!==null && (typeof date!=="string" || validatePromiseDate(date)))
    return bad("Choose a valid upcoming review date.");
  if(["callback","missed"].includes(result) && date===null) return bad("Choose a valid upcoming review date.");
  if(amount!==null && (!Number.isSafeInteger(amount) || amount<=0 || amount>2147483647)) return bad("Enter a whole taka amount.");
  const proposedDate = ["proposed","accepted"].includes(result) ? String(b.proposedDate ?? "") : null;
  const preferred = result==="contact_changed" ? String(b.preferredContact ?? "") : null;
  // v0.25.0: who started the conversation. A retailer who calls us or
  // comes to the office needs no prior call permission.
  const initiatedBy = modern && b.initiatedBy==="retailer" ? "retailer" : "us";
  if (modern && b.initiatedBy!==undefined && !["us","retailer"].includes(String(b.initiatedBy))) return bad("Say who started the conversation.");
  if(preferred!==null && !["phone","in_person","retailer_link","whatsapp"].includes(preferred)) return bad("Choose the new contact preference.");
  return withTx(async c=>{
    await c.query("SELECT pg_advisory_xact_lock(hashtext($1))",["review:"+tenant+":"+actor+":"+key]);
    const prior=(await c.query(`SELECT invoice_id,balance_version,result,category,detail,review_on::text AS date
      FROM follow_up_reviews WHERE distributor_id=$1 AND actor_id=$2 AND request_key=$3`,[tenant,actor,key])).rows[0];
    if(prior) return prior.invoice_id===invoiceId && prior.balance_version===version && prior.result===result &&
      prior.category===category && prior.detail===detail && prior.date===date
      ? {status:200,duplicate:true} : bad("This submission already has a different result. Refresh.",409);
    const shop=(await c.query(`SELECT s.id, s.phone FROM shops s JOIN invoices i ON i.shop_id=s.id
      WHERE i.id=$1 AND s.distributor_id=$2 AND i.distributor_id=$2 FOR NO KEY UPDATE OF s`,[invoiceId,tenant])).rows[0];
    if(!shop) return bad("Invoice unavailable.",404);
    await c.query("SELECT id FROM invoices WHERE id=$1 FOR UPDATE",[invoiceId]);
    // Contact rules + collection policy, enforced here and not only in
    // the screen (quiet hours / attempt caps / holds were UI-only).
    // - A conversation WE started (modern or legacy no-channel payload;
    //   legacy is treated as a phone contact we initiated) needs the
    //   retailer's call permission on the phone, and a retailer who
    //   asked not to be contacted is not phoned, visited, or met
    //   in person at our initiation either.
    // - Policy blocks (quiet hours, 7-day attempt cap, dispute/human-help holds; a scheduled review date does not
    //   block recording contact that already happened) refuse collection outcomes
    //   we initiate. Protective outcomes (stop/help/dispute) are never
    //   policy-blocked: recording the retailer's protection must not
    //   depend on the hour or the attempt count.
    // - Anything the retailer started needs no permission; it is
    //   staff-asserted, so the audit record says so (below).
    const protective = ["stop","help","dispute"].includes(result);
    // An AI call had permission when it was dialled. A dispute or a wish for a
    // person heard on it is still filed if permission was withdrawn meanwhile.
    if (initiatedBy==="us" && result!=="stop" && !(ai && protective)) {
      const perm=(await c.query(`SELECT p.*, ${NO_CONTACT_SQL} AS no_contact FROM shop_permissions p WHERE p.shop_id=$1`,[shop.id])).rows[0];
      const rec:ConsentRecord|null = perm ? {calls_allowed:perm.calls_allowed?1:0, channel:String(perm.channel), scope:perm.scope,
        consent_version:perm.consent_version, withdrawn_at:perm.withdrawn_at ? new Date(perm.withdrawn_at).toISOString() : null,
        consent_granted_at:perm.consent_granted_at ? new Date(perm.consent_granted_at).toISOString() : null} : null;
      if (perm?.no_contact)
        return bad("This retailer asked not to be contacted. Record a conversation only if they contacted you.",403);
      // v0.26.0: a call we started needs a real number. "abc" or a
      // landline-shaped string can never have been dialled, so a phone
      // outcome against it is refused until the number is corrected.
      if (channel==="phone" && !isUsableBDPhone(shop.phone))
        return bad("This retailer has no valid phone number on record. Correct the number on the retailer page before recording a call.",409);
      const demoGrant = consentKind(rec)==="demo" && process.env.DUEMATE_DEMO_DATASET==="true"
        && (await c.query("SELECT disposable FROM dataset_settings LIMIT 1")).rows[0]?.disposable===true;
      if ((channel==="phone" || channel===null) && !hasCallConsent(rec) && !demoGrant)
        return bad("No call permission is on record for this retailer. Record the conversation only if they called you.",403);
    }
    const state=(await c.query("SELECT status,balance_version,accounting_remainder,pending_declarations,pending_adjustments FROM invoice_financial_state WHERE id=$1",[invoiceId])).rows[0];
    // Pending verification (reported cash / credit note awaiting a
    // decision) blocks collection outcomes server-side, whoever
    // started the conversation — the balance is not settled yet.
    // Protective and no-contact outcomes still record.
    const collectionOutcome = ["discussed","proposed","accepted","callback","declined","payment_reported","contact_changed"].includes(result);
    if (collectionOutcome && (Number(state.pending_declarations)>0 || Number(state.pending_adjustments)>0))
      return bad("Waiting for verification on this bill — verify the reported cash or decide the credit note before recording a collection outcome.",409);
    const anyState=["stop","contact_changed","identity_failed","missed","unavailable"].includes(result);
    if(!anyState && (state.status!=="OPEN" || state.balance_version!==version))
      return bad("Invoice changed or collection paused. Refresh before recording.",409);
    const owed=Math.max(0,Number(state.accounting_remainder));
    // What a shop told the AI is kept as it was said, even when it is more than this bill.
    if(!ai && result==="payment_reported" && amount!>owed) return bad(`That is more than the ${formatTaka(owed)} still owed on this bill.`);
    if (initiatedBy==="us" && !protective) {
      const policy = await evaluateCollectionPolicy({
        distributorId: tenant, shopId: shop.id, invoiceId,
        actor: "staff:"+actor, channel: "phone_call", record: false, client: c, ignoreAwaitingReview: true, now: ai?.at,
      });
      if (!policy.allowed)
        return bad(`Contact policy: ${policy.reason} Try again: ${policy.reconsider}. If the retailer contacted you, record it under “They contacted us”.`,403);
    }
    const who=ai?.who ?? "staff:"+actor;
    let proposalId:number|null=null;
    if(result==="proposed" || result==="accepted"){
      const p=await recordProposal(tenant,actor,{invoiceId,amount:amount!,date:proposedDate!,proposedBy:"retailer",
        retailerSaidYes:result==="accepted",channel:channel as "phone"|"in_person"|"visit",version,note:note??""},c);
      if(p.status!==201) return bad(String(p.error ?? "These terms cannot be proposed."),p.status);
      proposalId=Number(p.proposalId);
    }
    // The retailer's own request, heard by staff: recorded on a retailer
    // channel so every screen reads it as "the retailer withdrew".
    if(result==="stop") await setPermission(shop.id,false,{capturedBy:who,channel:channel==="visit"||channel==="in_person"?"retailer-in-person":"retailer-phone"},c);
    if(result==="contact_changed") await c.query("UPDATE shops SET preferred_contact=$2, contact_note=coalesce($3, contact_note) WHERE id=$1",[shop.id,preferred,note]);
    if(result==="dispute") try { await openDispute(Number(invoiceId),detail!,category!,c,{openedBy:who,disputedAmount:amount}); }
      catch(e) { if(/disputed amount/.test((e as Error).message)) return bad((e as Error).message); throw e; }
    if(result==="help" || result==="dispute"){
      await c.query("UPDATE retailer_proposals SET expires_at=now() WHERE invoice_id=$1 AND consumed_by IS NULL AND expires_at>now()",[invoiceId]);
      await c.query("UPDATE browser_negotiations SET stopped=true,confirmed=false,proposal=NULL WHERE invoice_id=$1",[invoiceId]);
      await c.query(`UPDATE commitment_proposals SET status='withdrawn',decided_via='staff-withdrawal',decided_at=now()
        WHERE invoice_id=$1 AND status='awaiting_retailer'`,[invoiceId]);
    }
    if(result==="help"){
      await c.query("UPDATE invoices SET status='RETAILER_HOLD' WHERE id=$1",[invoiceId]);
      await c.query("INSERT INTO escalations(invoice_id,summary) VALUES($1,$2)",[invoiceId,(ai ? "The retailer asked an AI call for a person." : "Staff reported a request for human help.")+" Collection paused."]);
    }
    // A shop visit recorded here is a field visit too (2026-12-21
    // E2E: visit saved on the bill but Routes showed none, because
    // Routes reads field_visits and this path only wrote the review).
    // Same transaction, mapped outcome; Routes/visits-today/review
    // queue now agree with the bill's history.
    if (channel === "visit") {
      const visitOutcome = visitOutcomeForResult(result);
      await c.query(`INSERT INTO field_visits (distributor_id, shop_id, invoice_id, recorded_by, outcome, proposed_amount, proposed_date, note)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [tenant, shop.id, invoiceId, actor, visitOutcome,
         ["proposed","accepted"].includes(result) ? amount : null,
         ["proposed","accepted"].includes(result) ? proposedDate : null,
         note ?? ""]);
    }
    await c.query(`INSERT INTO follow_up_reviews
      (invoice_id,distributor_id,actor_id,request_key,balance_version,result,category,detail,review_on,channel,identity,amount,proposal_id,note,initiated_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [invoiceId,tenant,actor,key,version,result,category,detail,date,channel,identity,amount,proposalId,note,initiatedBy]);
    // Count the reported attempt conservatively, even a missed call.
    await recordContact(tenant,shop.id,Number(invoiceId),"follow_up",who,ai ? "noted" : "reported",
      (ai ? "AI call: " : "staff report: ")+result+(initiatedBy==="retailer" ? "; retailer-initiated as recorded by staff — not independently verified" : ""),c);
    if(result==="stop") await recordContact(tenant,shop.id,Number(invoiceId),"contact_withdrawn",who,"withdrawn",ai ? "AI call" : "staff report",c);
    await ai?.onSaved(c,proposalId);
    return {status:201,duplicate:false,proposalId,initiatedBy,retailerInitiatedUnverified:initiatedBy==="retailer"};
  });
}
