// Lists old records worth a look. Read-only. Exit 0 whatever it lists, so an
// operator can run it freely; with --strict (CI) a finding exits 1.
import pg from "pg";

const client = new pg.Client({connectionString:process.env.DATABASE_URL});
await client.connect();
try {
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const {rows:payments}=await client.query(`
    SELECT s.distributor_id AS tenant,p.id AS payment_id,p.invoice_id,p.shop_id,p.source,p.environment,
      p.amount,p.matched,(p.invoice_id IS NOT NULL) AS linked,p.reference,i.number,i.status AS original_invoice_status,
      i.amount AS face,p.attempt_id,a.bkash_payment_id,a.bkash_trx_id,a.status AS attempt_status,
      (SELECT coalesce(sum(v.amount),0) FROM allocated_payments v WHERE v.invoice_id=i.id) AS qualifying_allocations,
      (SELECT coalesce(jsonb_agg(pr.id ORDER BY pr.id),'[]') FROM promises pr WHERE pr.invoice_id=i.id) AS promises,
      (SELECT coalesce(jsonb_agg(r.code ORDER BY r.id),'[]') FROM promises pr JOIN receipts r ON r.promise_id=pr.id WHERE pr.invoice_id=i.id) AS historical_receipts
    FROM payments p LEFT JOIN invoices i ON i.id=p.invoice_id LEFT JOIN shops s ON s.id=coalesce(i.shop_id,p.shop_id)
      LEFT JOIN payment_attempts a ON a.id=p.attempt_id
    WHERE p.environment IN ('legacy-review','simulation')
    ORDER BY s.distributor_id,p.invoice_id,p.id`);
  const groups=new Map(),invoices=new Map();
  for(const row of payments){
    const key=JSON.stringify([row.tenant,row.source,row.environment,row.matched,row.linked]);
    const group=groups.get(key)??{tenant:row.tenant,source:row.source,environment:row.environment,matched:row.matched,linked:row.linked,count:0,amount:0};
    group.count++;group.amount+=row.amount;groups.set(key,group);
    if(row.invoice_id)invoices.set(row.invoice_id,{tenant:row.tenant,invoice:row.invoice_id,number:row.number,storedStatus:row.original_invoice_status,
      face:row.face,qualifyingAllocations:Number(row.qualifying_allocations),accountingRemainder:row.face-Number(row.qualifying_allocations),
      priorReceipts:row.historical_receipts,priorPromises:row.promises});
  }
  // v0.28.0 (AUTH-1): retailers who refused contact themselves and whose
  // refusal was later overwritten only by staff switches (the old route
  // allowed it). Ids only, nothing is changed: the owner decides. A refusal
  // the pre-0039 phone-change trigger wrote is not the retailer's word.
  const {rows:overwritten}=await client.query(`
    SELECT s.distributor_id AS tenant,p.shop_id AS shop,p.calls_allowed AS "switchedOn"
    FROM shop_permissions p JOIN shops s ON s.id=p.shop_id
    JOIN LATERAL (SELECT max(e.id) AS id FROM consent_events e WHERE e.shop_id=p.shop_id AND NOT e.allowed AND e.channel LIKE 'retailer%'
      AND NOT EXISTS(SELECT 1 FROM contact_assignments a WHERE a.shop_id=e.shop_id AND a.valid_until=e.recorded_at)) r ON r.id IS NOT NULL
    WHERE EXISTS(SELECT 1 FROM consent_events e WHERE e.shop_id=p.shop_id AND e.id>r.id AND e.channel='staff-toggle')
      AND NOT EXISTS(SELECT 1 FROM consent_events e WHERE e.shop_id=p.shop_id AND e.id>r.id AND e.channel NOT IN ('staff-toggle','contact-change'))
    ORDER BY s.distributor_id,p.shop_id`);
  // v0.28.0 (FIN-6): bKash items closed with a note (e.g. "refunded offline")
  // whose money was also applied to the bill by a second tab. Listed only:
  // the owner checks each and, if the refund is real, reverses the payment.
  const {rows:notedAndApplied}=await client.query(`
    SELECT i.distributor_id AS tenant,pr.id AS reconciliation_id,pr.payment_id,pr.invoice_id,pr.amount
    FROM payment_reconciliations pr JOIN payments p ON p.id=pr.payment_id JOIN invoices i ON i.id=pr.invoice_id
    WHERE pr.status='RESOLVED' AND p.matched AND pr.resolution_note NOT LIKE 'Applied to invoice %'
    ORDER BY i.distributor_id,pr.id`);
  // v0.28.0 (FIN-1): cash receipts with more on bills than was received —
  // a line re-applied in owner review before v0.28.0 was not counted.
  const {rows:overAllocated}=await client.query(`
    WITH RECURSIVE line(receipt,id) AS (
      SELECT payment_id,allocation_payment_id FROM cash_assignments WHERE allocation_payment_id IS NOT NULL
      UNION SELECT l.receipt,a.new_payment FROM line l JOIN allocation_reviews a ON a.original_payment=l.id WHERE a.new_payment IS NOT NULL)
    SELECT s.distributor_id AS tenant,r.id AS payment_id,r.amount AS received,sum(p.amount)::int AS allocated,
      array_agg(DISTINCT p.invoice_id) AS invoice_ids
    FROM line l JOIN payments p ON p.id=l.id AND p.matched JOIN payments r ON r.id=l.receipt JOIN shops s ON s.id=r.shop_id
    GROUP BY s.distributor_id,r.id,r.amount HAVING sum(p.amount)>r.amount ORDER BY 1,2`);
  // v0.28.0 (FIN-2/FIN-3): held bills nothing holds any more. Staff release
  // them in the app: close the human-help case again, or resolve the
  // already decided dispute again.
  const {rows:strandedHolds}=await client.query(`
    SELECT i.distributor_id AS tenant,i.id AS invoice_id,i.status FROM invoices i
    WHERE (i.status='RETAILER_HOLD' AND NOT EXISTS(SELECT FROM escalations e WHERE e.invoice_id=i.id AND e.status='OPEN'))
      OR (i.status='DELIVERY_REVIEW' AND NOT EXISTS(SELECT FROM promises p JOIN LATERAL (SELECT decision FROM deliveries d WHERE d.promise_id=p.id ORDER BY d.id DESC LIMIT 1) d ON true
        WHERE p.invoice_id=i.id AND p.status='REVIEW' AND (d.decision->>'collectionHold')::boolean))
    ORDER BY 1,2`);
  // v0.28.0 (FIN-4/9/12/13, F8): kept promises the bill's verified money
  // cannot cover, and broken ones that hold a kept receipt (unless a
  // recorded reversal explains it). The sum is only a first filter: on a
  // fully paid bill a promise needs less than its amount when part was a
  // credit note or earlier cash, so the app's own calculation decides.
  const {rows:maybeWithoutMoney}=await client.query(`
    SELECT i.distributor_id AS tenant,i.id AS invoice_id,k.promised_kept,k.broken_with_receipt,
      (SELECT coalesce(sum(a.amount),0)::int FROM allocated_payments a WHERE a.invoice_id=i.id) AS verified
    FROM invoices i JOIN LATERAL (SELECT coalesce(sum(p.amount) FILTER (WHERE p.status='KEPT'),0)::int AS promised_kept,
        count(*) FILTER (WHERE p.status='BROKEN' AND EXISTS(SELECT FROM receipts r WHERE r.promise_id=p.id)
          AND NOT EXISTS(SELECT FROM invoice_events e WHERE e.invoice_id=i.id AND e.kind='promise no longer covered' AND e.details->>'promiseId'=p.id::text))::int AS broken_with_receipt
      FROM promises p WHERE p.invoice_id=i.id) k ON true
    WHERE k.broken_with_receipt>0 OR k.promised_kept>(SELECT coalesce(sum(a.amount),0) FROM allocated_payments a WHERE a.invoice_id=i.id)
    ORDER BY 1,2`);
  // Needs migration 0041 and a Node that strips types; without either, every
  // candidate is listed (this is also run before an upgrade).
  const {rows:[ready]}=await client.query("SELECT 1 FROM information_schema.columns WHERE table_schema=ANY(current_schemas(false)) AND table_name='promises' AND column_name='kept_at'");
  const coverage=ready&&maybeWithoutMoney.length?await import("../lib/bill-coverage.ts").catch(()=>null):null;
  const keptWithoutMoney=[];
  for(const row of maybeWithoutMoney){
    if(coverage && !row.broken_with_receipt){
      const bill=await coverage.billCoverageTx(client,row.invoice_id),{whole}=coverage.coverageOf(bill);
      if(bill.promises.every((p)=>p.status!=="KEPT"||whole.has(p.id)))continue;
    }
    keptWithoutMoney.push(row);
  }
  const listing=(items)=>({count:items.length,items});
  const report={readOnly:true,cashReceiptsOverAllocated:listing(overAllocated),strandedHolds:listing(strandedHolds),keptPromisesWithoutMoney:listing(keptWithoutMoney),bkashNotedAndApplied:{count:notedAndApplied.length,items:notedAndApplied},optOutsOverwrittenByStaff:{count:overwritten.length,shops:overwritten},groups:[...groups.values()],invoices:[...invoices.values()],payments};
  console.log(JSON.stringify(report,null,2));
  if(process.argv.includes("--strict")){
    const found=["cashReceiptsOverAllocated","strandedHolds","keptPromisesWithoutMoney","bkashNotedAndApplied","optOutsOverwrittenByStaff"].filter((k)=>report[k].count>0);
    if(found.length){console.error("ledger-review --strict: "+found.join(", "));process.exitCode=1;}
  }
  await client.query("COMMIT");
}finally{await client.end();}
