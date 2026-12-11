import {makeIsolatedSchema,dropIsolatedSchema} from "../tests/pg-isolated-schema.mjs";
const {pool,schema}=await makeIsolatedSchema("query_profile");
try{
  await pool.query("INSERT INTO shops(name,phone,weekly_cap,distributor_id) SELECT 'Synthetic '||n,'',50000,1+n%2 FROM generate_series(1,2000)n");
  await pool.query("INSERT INTO invoices(shop_id,number,amount,due_date) SELECT s.id,'PROFILE-'||s.id||'-'||n,40000,current_date FROM shops s CROSS JOIN generate_series(1,10)n");
  await pool.query("INSERT INTO promises(invoice_id,amount,promised_date,status) SELECT id,1000,current_date,'LOCKED' FROM invoices WHERE id%4=0");
  for(const table of ["shops","invoices","promises"])await pool.query("ANALYZE "+table);
  const plans={};
  for(const [key,sql] of Object.entries({
    retailerInvoices:"SELECT * FROM invoices WHERE shop_id=108 ORDER BY due_date,id",
    weeklyCapacity:"SELECT sum(p.amount) FROM shops own JOIN shops s ON s.business_id=own.business_id JOIN invoices i ON i.shop_id=s.id JOIN promises p ON p.invoice_id=i.id WHERE own.id=108 AND i.status='OPEN' AND p.status='LOCKED' AND p.promised_date BETWEEN current_date AND current_date+6"
  })){
    const root=(await pool.query("EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) "+sql)).rows[0]["QUERY PLAN"][0];
    const nodes=[];function visit(p){nodes.push([p["Node Type"],p["Index Name"]??p["Relation Name"]??"",p["Actual Rows"]]);for(const child of p.Plans??[])visit(child);}
    visit(root.Plan);plans[key]={milliseconds:root["Execution Time"],sharedHitBlocks:root.Plan["Shared Hit Blocks"],nodes};
  }
  console.log(JSON.stringify({shops:2000,invoices:20000,commitments:5000,plans},null,2));
}finally{await dropIsolatedSchema(schema,pool);}
