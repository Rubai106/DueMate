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
  console.log(JSON.stringify({readOnly:true,groups:[...groups.values()],invoices:[...invoices.values()],payments},null,2));
  await client.query("COMMIT");
}finally{await client.end();}
