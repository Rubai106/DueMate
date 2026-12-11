import assert from "node:assert/strict";
import {randomBytes,createHash} from "node:crypto";
import {mkdtemp,writeFile,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {gzipSync,gunzipSync} from "node:zlib";
import pg from "pg";
import {runMigrations} from "./migrate.mjs";

const source=new URL(process.env.DATABASE_URL);
assert.ok(["127.0.0.1","localhost","[::1]"].includes(source.hostname) && source.pathname.endsWith("_demo"));
const quote=s=>'"'+s.replaceAll('"','""')+'"';
const hash=s=>createHash("sha256").update(s).digest("hex");
const name="duemate_restore_"+randomBytes(10).toString("hex")+"_demo";
const target=new URL(source); target.pathname="/"+name;
const dir=await mkdtemp(path.join(tmpdir(),"duemate-fixture-recovery-"));
const archive=path.join(dir,"fixture.json.gz");
const open=async url=>{const conn=new pg.Client({connectionString:url.href});await conn.connect();return conn;};
async function snapshot(conn){
  const image={tables:{},sequences:{}};
  const tables=await conn.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename");
  for(const {tablename} of tables.rows){
    const rows=await conn.query("SELECT to_jsonb(t)::text AS row FROM public."+quote(tablename)+" t ORDER BY to_jsonb(t)::text COLLATE \"C\"");
    image.tables[tablename]=rows.rows.map(r=>r.row);
  }
  const seqs=await conn.query("SELECT sequencename FROM pg_sequences WHERE schemaname='public' ORDER BY sequencename");
  for(const {sequencename} of seqs.rows){
    image.sequences[sequencename]=(await conn.query("SELECT last_value::text,is_called FROM public."+quote(sequencename))).rows[0];
  }
  return image;
}
const conn=await open(source);
try {
  assert.equal((await conn.query("SELECT disposable FROM dataset_settings")).rows[0].disposable,true);
  if(process.argv.includes("--with-recovery-fixture")){
    await conn.query("BEGIN");
    const historical=await conn.query("SELECT 1 FROM historical_cases LIMIT 1");
    if(!historical.rowCount){
      const invoice=await conn.query("INSERT INTO invoices(shop_id,number,amount,due_date,status) SELECT min(id),'RECOVERY-HISTORY',1000,current_date,'SETTLED' FROM shops RETURNING id");
      await conn.query("INSERT INTO payments(invoice_id,amount,source,reference,environment,matched) VALUES($1,1000,'BKASH','Synthetic recovery-only reference','legacy-review',true)",[invoice.rows[0].id]);
      await conn.query("SELECT import_historical_cases()");
    }
    const photos=await conn.query("SELECT 1 FROM delivery_photos LIMIT 1");
    if(!photos.rowCount){
      const delivery=(await conn.query("INSERT INTO deliveries(promise_id,delivery_date,evidence) SELECT min(id),current_date,'Synthetic recovery photo' FROM promises RETURNING id")).rows[0].id;
      await conn.query("INSERT INTO delivery_photos(delivery_id,png) VALUES($1,$2)",[delivery,await readFile(new URL("../tests/fixtures/khata-sample.png",import.meta.url))]);
    }
    await conn.query("COMMIT");
  }
  await conn.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const sourceImage=await snapshot(conn);
  await writeFile(archive,gzipSync(JSON.stringify(sourceImage)),{mode:0o600});
  await conn.query("COMMIT");
  await conn.query("CREATE DATABASE "+quote(name)+" TEMPLATE template0");
}finally{await conn.end();}
try {
  await runMigrations({databaseUrl:target.href});
  const restored=await open(target);
  try{
    const image=JSON.parse(gunzipSync(await readFile(archive)));
    const tables=Object.keys(image.tables);
    await restored.query("BEGIN");
    assert.equal((await restored.query("SELECT current_database()=$1 AND pg_get_userbyid(datdba)=current_user AS ok FROM pg_database WHERE datname=current_database()",[name])).rows[0].ok,true);
    await restored.query("SET LOCAL session_replication_role=replica");
    await restored.query("TRUNCATE "+tables.map(quote).join(","));
    for(const table of tables){
      if(image.tables[table].length)
        await restored.query("INSERT INTO "+quote(table)+" OVERRIDING SYSTEM VALUE SELECT * FROM jsonb_populate_recordset(NULL::"+quote(table)+",$1)",["["+image.tables[table].join(",")+"]"]);
    }
    for(const [seq,v] of Object.entries(image.sequences))
      await restored.query("SELECT setval($1::regclass,$2,$3)",[quote(seq),v.last_value,v.is_called]);
    await restored.query("COMMIT");
    const actual=await snapshot(restored);
    assert.equal(hash(JSON.stringify(actual)),hash(JSON.stringify(image)));
    const photo=(await restored.query("SELECT png FROM delivery_photos ORDER BY delivery_id LIMIT 1")).rows[0]?.png;
    const totals=(await restored.query("SELECT sum(amount)::text AS face,sum(allocated_total)::text AS allocated,sum(collectible)::text AS collectible FROM invoice_financial_state")).rows[0];
    const evidence={totals,photoBytes:photo?.length??0,photoSha256:photo?hash(photo):null,database:name,sourceDisconnected:true,format:"gzip PostgreSQL JSON records and sequence positions",tables:tables.length,
      rows:Object.fromEntries(tables.map(t=>[t,image.tables[t].length])),archiveSha256:hash(await readFile(archive)),
      recoveredDataSha256:hash(JSON.stringify(actual)),allTableAndSequenceHashesMatch:true};
    await writeFile("CONGRESS/rc2/evidence/restore.json",JSON.stringify(evidence,null,2)+"\n");
    console.log("Recovered",tables.length,"tables into",name);
  }finally{await restored.end();}
}finally{await rm(archive,{force:true});await rm(dir,{recursive:true,force:true});}
