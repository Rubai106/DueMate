import {randomUUID,randomBytes,scryptSync} from "node:crypto";
import assert from "node:assert/strict";
import { mkdir,writeFile } from "node:fs/promises";
import path from "node:path";
import pg from "pg";
import { chromium } from "playwright-core";
const base=new URL(process.env.DUEMATE_REHEARSAL_URL||"http://localhost:3420");
const url=new URL(process.env.DATABASE_URL);
if(!["localhost","127.0.0.1","[::1]"].includes(base.hostname)||!["localhost","127.0.0.1","[::1]"].includes(url.hostname)||!/_demo$/.test(url.pathname))throw Error("Local demo origins only");
const out=process.env.DUEMATE_EVIDENCE_OUTPUT||"CONGRESS/evidence";
await mkdir(out,{recursive:true});
const c=new pg.Client({connectionString:url.href});await c.connect();
let browser,ownerId;
const started=Date.now();
try{
  assert.equal((await c.query("SELECT disposable FROM dataset_settings")).rows[0].disposable,true);
  const fixture=(await c.query("SELECT id,shop_id,number,balance_version FROM invoices WHERE number IN ('STAGE-250','INV-225')")).rows;
  const stage=fixture.find(i=>i.number==="STAGE-250"),control=fixture.find(i=>i.number==="INV-225");assert.ok(stage&&control);
  const day=(await c.query("SELECT (now() AT TIME ZONE 'Asia/Dhaka')::date::text AS date")).rows[0].date;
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
  const staff=await newPage(1280),retailer=await newPage(360);

  await goto(staff,"/login");await staff.locator("input").first().fill("demo-staff-d2");await staff.locator('input[type="password"]').last().fill("demo-d2-staff");
  const [loginResponse]=await Promise.all([staff.waitForResponse(r=>r.url().endsWith("/api/auth/login")),staff.getByRole("button",{name:/sign in/i}).first().click()]);if(!loginResponse.ok())throw Error("Fixture sign in returned "+loginResponse.status()+" "+await loginResponse.text());await staff.getByRole("link",{name:"Go to the dashboard"}).click();
  await goto(staff,"/dashboard/queue");await staff.screenshot({path:path.join(out,"staff-queue.png")});
  const link=await post(staff,"/api/retailer/links",{shopId:stage.shop_id});assert.equal(link.status,200);
  await goto(retailer,link.data.link.replace(new URL(link.data.link).origin,base.origin));
  await Promise.all([retailer.waitForURL("**/retailer"),retailer.getByRole("button",{name:"Open your bills"}).click()]);
  await goto(retailer,"/retailer?number=STAGE-250");
  const confirmButton=retailer.getByRole("button",{name:/40,000 নিশ্চিত করুন|Confirm.*40,000/i});
  const [balanceConfirm]=await Promise.all([retailer.waitForResponse(r=>r.url().endsWith("/api/retailer/confirm")),confirmButton.click()]);assert.equal(balanceConfirm.status(),201,await balanceConfirm.text());await retailer.reload({waitUntil:"networkidle"});
  const widths=[];
  for(const width of [360,390,430,768,1024,1280,1440]){
    await retailer.setViewportSize({width,height:900});
    const actual=await retailer.evaluate(()=>({w:innerWidth,scroll:document.documentElement.scrollWidth}));
    assert.ok(actual.scroll<=actual.w+1,JSON.stringify(actual));widths.push(actual.w);
  }
  await retailer.setViewportSize({width:360,height:900});await retailer.getByText("STAGE-250",{exact:true}).evaluate(e=>e.scrollIntoView({block:"start"}));await retailer.screenshot({path:path.join(out,"retailer-360.png")});
  await goto(staff,"/dashboard/promises");
  const balance=await post(staff,"/api/promises",{invoiceId:control.id,amount:25000,promisedDate:day});assert.equal(balance.status,400);
  await goto(staff,"/dashboard/queue");
  async function reply(action){
    const [response]=await Promise.all([staff.waitForResponse(r=>r.url().endsWith("/api/call/respond")),action()]);return {status:response.status(),data:await response.json()};
  }
  const opening=await reply(()=>staff.getByRole("button",{name:/Start the demo call/}).click());assert.equal(opening.status,200);
  const input=staff.getByRole("textbox",{name:"Type your reply as the retailer"});
  await input.fill("২৫০০০ টাকা "+day);
  const offer=await reply(()=>staff.getByRole("button",{name:"Send",exact:true}).click());assert.ok(offer.data.reply.includes(day));
  await input.fill("জি");const confirmed=await reply(()=>staff.getByRole("button",{name:"Send",exact:true}).click());assert.equal(confirmed.data.action.type,"PROMISE");
  const spoken=await reply(()=>staff.getByRole("button",{name:/Lock a partial promise/}).click());assert.equal(spoken.status,409);
  await staff.getByText(/Exceeds the retailer/).scrollIntoViewIfNeeded();
  await staff.screenshot({path:path.join(out,"capacity-refusal.png")});
  const refused=await post(staff,"/api/promises",{invoiceId:stage.id,amount:25000,promisedDate:day});assert.equal(refused.status,409);assert.deepEqual(refused.data.options,[]);
  await retailer.getByLabel(/টাকার পরিমাণ|Whole taka/).fill("২০০০০");
  await retailer.getByRole("textbox",{name:/পরিশোধের তারিখ|Payment date/}).fill(day);
  await retailer.getByRole("button",{name:/প্রস্তাবটি দেখুন|Review my proposal/}).click();
  await retailer.getByRole("button",{name:/হ্যাঁ, নিশ্চিত করছি|Confirm these terms/}).click();
  const proofLink=retailer.locator('a[href*="/receipts/verify?code=DM-"]').first();await proofLink.waitFor();
  const proofUrl=await proofLink.getAttribute("href");await goto(retailer,proofUrl);
  await retailer.getByText(/Valid receipt/).first().waitFor();await retailer.screenshot({path:path.join(out,"agreement-receipt.png")});
  const owner=await newPage(1024),name="rehearsal-"+randomUUID(),password=randomUUID(),salt=randomBytes(16);
  ownerId=(await c.query("INSERT INTO users(username,password_hash,role,distributor_id,password_changed_at) VALUES($1,$2,'admin',2,now()) RETURNING id",[name,salt.toString("hex")+":"+scryptSync(password,salt,64).toString("hex")])).rows[0].id;
  await goto(owner,"/login");assert.equal((await post(owner,"/api/auth/login",{username:name,password})).status,200);
  const cashPayload={invoiceId:stage.id,amount:5000,idempotencyKey:randomUUID()};
  const cash=await post(staff,"/api/payments/cash",cashPayload);assert.equal(cash.status,200);assert.equal((await post(staff,"/api/payments/cash",cashPayload)).data.paymentId,cash.data.paymentId);
  const posted=await post(owner,"/api/payments/cash/confirm",{paymentId:cash.data.paymentId});assert.equal(posted.data.remaining,35000,JSON.stringify(posted.data));
  await goto(retailer,"/retailer?number=STAGE-250");await retailer.getByText(/35,000/).first().waitFor();await retailer.screenshot({path:path.join(out,"partial-payment.png")});
  const payment=(await c.query("SELECT code FROM agreement_evidence WHERE kind='payment' AND invoice_id=$1",[stage.id])).rows[0];assert.ok(payment);
  await goto(owner,"/receipts/verify?code="+payment.code);await owner.getByText(/Valid receipt/).first().waitFor();
  await goto(retailer,"/retailer?number=STAGE-250");await retailer.getByRole("button",{name:/এখন দিতে পারব না|I cannot pay now/}).click();
  await retailer.getByText(/আদায়ের অনুরোধ বন্ধ|আদায় স্থগিত|Collection paused/).first().waitFor();
  const blocked=await post(staff,"/api/promises",{invoiceId:stage.id,amount:100,promisedDate:day});assert.equal(blocked.status,409);
  const onDb=(await c.query(`SELECT i.status,(SELECT COUNT(*) FROM confirmations WHERE invoice_id=i.id)::int AS agreed,
    (SELECT COUNT(*) FROM agreement_evidence WHERE invoice_id=i.id AND kind='commitment')::int AS receipts,
    (SELECT COALESCE(SUM(amount),0) FROM allocated_payments WHERE invoice_id=i.id)::int AS paid FROM invoices i WHERE i.id=$1`,[stage.id])).rows[0];
  assert.deepEqual(onDb,{status:"RETAILER_HOLD",agreed:1,receipts:1,paid:5000});
  const result={dataset:"disposable",day,browser:browser.version(),elapsedSeconds:(Date.now()-started)/1000,partialRemaining:posted.data.remaining,browserProposal:spoken.status,widths,invoiceControl:balance.status,capRefusal:refused.status,afterDecline:blocked.status,stage:onDb};
  await writeFile(path.join(out,"rehearsal.json"),JSON.stringify(result,null,2)+"\n");console.log(JSON.stringify(result));
}finally{await browser?.close();if(ownerId)await c.query("UPDATE users SET active=false WHERE id=$1",[ownerId]);await c.end();}
