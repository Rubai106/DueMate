import pg from "pg";
const c=new pg.Client({connectionString:process.env.DATABASE_URL});
await c.connect();
try{
  await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const run=async(sql)=>(await c.query(sql)).rows;
  const summary=await run(`SELECT (SELECT count(*) FROM shops) shops,(SELECT count(*) FROM invoices) invoices,
    (SELECT coalesce(sum(amount),0) FROM invoices) face,(SELECT coalesce(sum(amount),0) FROM allocated_payments) allocated,
    (SELECT count(*) FROM receipts) historical_receipts,(SELECT count(*) FROM agreement_evidence) typed_receipts,
    (SELECT disposable FROM dataset_settings) disposable`);
  const legacy=await run(`SELECT p.invoice_id,p.environment,count(*) payments,sum(p.amount) affected_amount,i.status,
    (SELECT count(*) FROM promises pr WHERE pr.invoice_id=i.id) related_promises,
    (SELECT count(*) FROM receipts r JOIN promises pr ON pr.id=r.promise_id WHERE pr.invoice_id=i.id) related_receipts
    FROM payments p LEFT JOIN invoices i ON i.id=p.invoice_id WHERE p.environment IN ('simulation','legacy-review')
    GROUP BY p.invoice_id,p.environment,i.id,i.status ORDER BY p.invoice_id`);
  const review=await run(`SELECT i.id,i.amount,i.status,coalesce(sum(a.amount),0) verified_allocation
    FROM invoices i LEFT JOIN allocated_payments a ON a.invoice_id=i.id GROUP BY i.id
    HAVING coalesce(sum(a.amount),0)>i.amount OR (i.status='SETTLED' AND coalesce(sum(a.amount),0)<>i.amount)`);
  const ambiguity=await run(`SELECT array_agg(id ORDER BY id) AS relationships,count(distinct business_id) AS private_groups
    FROM shops WHERE phone<>'' GROUP BY phone HAVING count(*)>1`);
  console.log(JSON.stringify({summary,legacy,review,ambiguity},null,2));
  await c.query("COMMIT");
}finally{await c.end();}
