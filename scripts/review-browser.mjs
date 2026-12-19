// SUPERSEDED (v0.25.0): pre-overhaul review script; it aborts on the renamed
// v0.25.0 UI and its results say nothing about the current build. Use
// scripts/journeys-0250.mjs + scripts/browser-check-hardening.mjs. Kept for
// history, not deleted.
import {randomUUID,randomBytes,scryptSync} from "node:crypto";
import assert from "node:assert/strict";
import pg from "pg";
import { chromium } from "playwright-core";
const base=new URL(process.env.DUEMATE_REHEARSAL_URL||"http://localhost:3420");
const url=new URL(process.env.DATABASE_URL);
if(!["localhost","127.0.0.1","[::1]"].includes(base.hostname)||!["localhost","127.0.0.1","[::1]"].includes(url.hostname)||!/_demo$/.test(url.pathname))throw Error("Local demo origins only");
const c=new pg.Client({connectionString:url.href});await c.connect();
let browser,ownerId;
const started=Date.now();
try{
  assert.equal((await c.query("SELECT disposable FROM dataset_settings")).rows[0].disposable,true);
  const executable=process.env.DUEMATE_BROWSER || (process.platform==="win32"?"C:/Program Files/Google/Chrome/Application/chrome.exe":"/usr/bin/google-chrome");
  browser=await chromium.launch({executablePath:executable,headless:true,args:["--disable-background-networking"]});
  const pages=[];
  async function newPage(w){
    const ctx=await browser.newContext({viewport:{width:w,height:900},reducedMotion:"reduce"});
    await ctx.route("**/*",route=>new URL(route.request().url()).origin===base.origin?route.continue():route.abort());
    await ctx.route("**/api/call/tts",r=>r.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:"Offline rehearsal"})}));
    const pg=await ctx.newPage();pg.setDefaultTimeout(10000);pages.push(pg);return pg;
  }
  async function goto(p,route){await p.goto(new URL(route,base).href,{waitUntil:"networkidle"});}
  async function post(p,route,body){
    return p.evaluate(async({route,body})=>{const token=document.cookie.split("; ").find(v=>v.startsWith("duemate_csrf="))?.split("=")[1];
      const res=await fetch(route,{method:"POST",headers:{"Content-Type":"application/json","x-csrf-token":token},body:JSON.stringify(body)});
      return {status:res.status,data:await res.json()};},{route,body});
  }
  const signup=await newPage(390);
  await goto(signup,"/login");
  const mobile="017"+String(Math.floor(Math.random()*1e8)).padStart(8,"0");
  const registration=await post(signup,"/api/auth/register",{businessName:"Synthetic review",ownerName:"Synthetic owner",mobile,password:randomUUID(),consent:true});
  assert.equal(registration.status,201);
  await goto(signup,"/dashboard/onboarding");
  await signup.getByText(/Start with one shop/).waitFor();
  assert.equal((await post(signup,"/api/workspace/adjustment-policy",{adjustmentApproval:"owner_only"})).status,200);
  const first=await post(signup,"/api/shops",{name:"Synthetic shop",weeklyCap:30000,phone:"01710000091"});
  assert.equal(first.status,201);
  const batch=await post(signup,"/api/import/confirm",{sourceKind:"csv",sourceName:"synthetic.csv",rows:[{shopName:"Synthetic shop",number:"IMPORT-1",amount:1000,dueDate:"2026-12-20"}]});
  assert.equal(batch.status,200);
  await goto(signup,"/dashboard/ledger");
  await signup.getByText(/IMPORT-1/).first().waitFor();
  console.log("Trial registration, workspace policy, shop and import via browser requests, onboarding and ledger verified");
  const owner=await newPage(360),name="review-"+randomUUID(),password=randomUUID(),salt=randomBytes(16);
  const tenant=(await c.query("INSERT INTO distributors(name) VALUES('Synthetic review') RETURNING id")).rows[0].id;
  ownerId=(await c.query("INSERT INTO users(username,password_hash,role,distributor_id,password_changed_at) VALUES($1,$2,'admin',$3,now()) RETURNING id",[name,salt.toString("hex")+":"+scryptSync(password,salt,64).toString("hex"),tenant])).rows[0].id;
  await goto(owner,"/login");
  assert.equal((await post(owner,"/api/auth/login",{username:name,password})).status,200);
  await goto(owner,"/dashboard/onboarding");
  await owner.getByText(/Start with one shop/).waitFor();
  await goto(owner,"/dashboard/queue");
  await owner.getByText(/Nothing outstanding/).waitFor();
  const shop=(await c.query("INSERT INTO shops(name,phone,weekly_cap,distributor_id) VALUES('Test shop','01710000980',50000,$1) RETURNING id",[tenant])).rows[0].id;
  await c.query("INSERT INTO invoices(shop_id,number,amount,due_date) SELECT $1,'QA-'||n,1000+n,current_date FROM generate_series(1,110)n",[shop]);
  // Disposable shop only. Set CALL_HOURS_START=00:00 and CALL_HOURS_END=23:59
  // on the isolated test server to exercise the in-person flow at night.
  await c.query(`INSERT INTO shop_permissions(shop_id,calls_allowed,channel,scope,consent_version,consent_granted_at)
    VALUES($1,true,'retailer-link','ai-calls','1',now())`,[shop]);
  await goto(owner,"/dashboard/queue?find=QA-109");
  // v0.24.0 Call Companion: in person → identity confirmed → willing → read back.
  await owner.locator("summary").filter({hasText:"Call companion"}).press("Enter");
  await owner.getByRole("button",{name:"Retailer is here in person"}).click();
  await owner.getByLabel("Owner or authorised person — confirmed").check();
  await owner.getByLabel("Yes",{exact:true}).check();
  await owner.getByRole("button",{name:/Retailer confirms terms here/}).click();
  const together=owner.locator("details").filter({hasText:"Start typed review together"});
  await together.getByRole("button",{name:"Start typed review together"}).click();
  const typed=owner.getByLabel("Type your reply as the retailer").first();
  const today=(await c.query("SELECT (now() AT TIME ZONE 'Asia/Dhaka')::date::text AS day")).rows[0].day;
  const send=async text=>{
    await typed.fill(text);
    const [response]=await Promise.all([owner.waitForResponse(r=>r.url().endsWith("/api/call/respond")),owner.getByRole("button",{name:"Send",exact:true}).first().click()]);
    assert.equal(response.status(),200);
    return response.json();
  };
  const proposal=await send("৫০০ টাকা "+today);
  assert.equal(proposal.action.type,"NONE");
  assert.match(proposal.reply,/৫০০/);
  const confirm=await send("জি");
  assert.equal(confirm.action.type,"PROMISE");
  assert.match(confirm.reply,/এখনও সংরক্ষণ করা হয়নি/);
  const promiseCount=async()=>Number((await c.query("SELECT count(*) FROM promises p JOIN invoices i ON i.id=p.invoice_id WHERE i.shop_id=$1",[shop])).rows[0].count);
  assert.equal(await promiseCount(),0);
  const [locked]=await Promise.all([owner.waitForResponse(r=>r.url().endsWith("/api/call/respond")),owner.getByRole("button",{name:/Lock a partial promise/}).click()]);
  assert.equal(locked.status(),201);
  assert.equal(await promiseCount(),1);
  console.log("Typed Bangla read-back, explicit agreement, separate staff lock verified");
  await goto(owner,"/dashboard/queue?sort=amount");
  await owner.getByRole("link",{name:"Next",exact:true}).click();
  await owner.getByText("Page 2 of 2",{exact:false}).first().waitFor();
  await owner.getByLabel("Search all cases").fill("QA-110");
  await owner.getByLabel("Search all cases").press("Enter");
  const brief=owner.locator("summary").filter({hasText:"Call companion"});
  await owner.waitForURL("**/*find=QA-110*");
  await owner.waitForLoadState("networkidle");
  assert.equal(await brief.count(),1);
  await brief.press("Enter");
  await owner.getByRole("button",{name:"Retailer is here in person"}).click();
  await owner.getByLabel("Owner or authorised person — confirmed").check();
  await owner.getByLabel("Yes",{exact:true}).check();
  await owner.getByLabel(/What happened\?/).selectOption("dispute");
  await owner.locator('select[name=category]').selectOption("RETURN");
  await owner.locator("textarea[name=detail]").fill("Synthetic return reported");
  const widths=[360,390,430,768,1024,1280,1440];
  for(const width of widths){
    await owner.setViewportSize({width,height:900});
    assert.ok(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"Overflow at "+width);
  }
  await owner.setViewportSize({width:360,height:900});
  assert.equal(await owner.evaluate(async()=> (await fetch("/api/follow-up",{method:"POST",body:"{}"})).status),403);
  const save=owner.getByRole("button",{name:"Open dispute",exact:true});
  await owner.route("**/api/follow-up",async route=>{
    await new Promise(resolve=>setTimeout(resolve,350));
    await route.abort();
  },{times:1});
  await save.click();
  await owner.getByText(/Result unknown/).waitFor();
  const [res]=await Promise.all([owner.waitForResponse(r=>r.url().endsWith("/api/follow-up")),save.click()]);
  assert.equal(res.status(),201);
  await owner.getByText(/Collection paused · disputed/i).first().waitFor();
  await owner.getByLabel("Follow-up blocked").first().waitFor();
  await goto(owner,"/dashboard/disputes");
  await owner.getByLabel("What we agreed").fill("Reviewed return record QA. No adjustment required.");
  await Promise.all([owner.waitForResponse(r=>r.url().endsWith("/api/disputes/resolve")&&r.ok()),owner.getByRole("button",{name:/Resolve & reopen/}).click()]);
  const decision=(await c.query("SELECT resulting_status,remaining FROM dispute_decisions WHERE actor_id=$1",[ownerId])).rows[0];
  assert.deepEqual(decision,{resulting_status:"OPEN",remaining:1110});
  const customer=await newPage(390);
  const link=await post(owner,"/api/retailer/links",{shopId:shop});
  assert.equal(link.status,200);
  await goto(customer,link.data.link.replace(new URL(link.data.link).origin,base.origin));
  await Promise.all([customer.waitForURL("**/retailer"),customer.getByRole("button",{name:"Open your bills"}).click()]);
  await goto(customer,"/retailer?number=QA-101");
  const inv=(await c.query("SELECT id,balance_version FROM invoices WHERE shop_id=$1 AND number='QA-101'",[shop])).rows[0];
  assert.equal((await post(customer,"/api/retailer/confirm",{invoiceId:inv.id,balanceVersion:inv.balance_version,amount:1101})).status,201);
  assert.equal((await post(customer,"/api/retailer/dispute",{invoiceId:inv.id,reason:"QA missing stock",category:"RETURN"})).status,201);
  await goto(customer,"/retailer?number=QA-101");
  await customer.getByText(/QA missing stock/).first().waitFor();
  console.log("Retailer one-time link, confirmation and dispute verified");
  console.log(JSON.stringify({browser:browser.version(),widths,pagination:true,retry:true,decision,ms:Date.now()-started}));
}finally{await browser?.close();if(ownerId)await c.query("UPDATE users SET active=false WHERE id=$1",[ownerId]);await c.end();}
