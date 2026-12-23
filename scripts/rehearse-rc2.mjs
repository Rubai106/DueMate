import {randomUUID,randomBytes,scryptSync} from "node:crypto";
import assert from "node:assert/strict";
import {mkdir,writeFile,mkdtemp,rm,stat} from "node:fs/promises";
import path from "node:path";
import {tmpdir} from "node:os";
import {execFileSync} from "node:child_process";
import pg from "pg";
import { chromium } from "playwright-core";
const base=new URL(process.env.DUEMATE_REHEARSAL_URL||"http://localhost:3432");
const url=new URL(process.env.DATABASE_URL);
if(!["localhost","127.0.0.1","[::1]"].includes(base.hostname)||!["localhost","127.0.0.1","[::1]"].includes(url.hostname)||!/_demo$/.test(url.pathname))throw Error("Local demo origins only");
const out=process.env.DUEMATE_EVIDENCE_OUTPUT||"CONGRESS/rc2/evidence";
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

  const frames=await mkdtemp(path.join(tmpdir(),"duemate-rc2-film-"));
  const shots=[],captions=[];
  let recording;
  async function scene(page,label){
    if(recording){await recording.send("Page.stopScreencast");await recording.detach();recording=null;}
    if(!page)return;
    captions.push({time:Date.now(),label});
    recording=await page.context().newCDPSession(page);
    const session=recording;
    session.on("Page.screencastFrame",frame=>{
      shots.push({time:Date.now(),data:frame.data});
      void session.send("Page.screencastFrameAck",{sessionId:frame.sessionId}).catch(()=>{});
    });
    await session.send("Page.startScreencast",{format:"jpeg",quality:75,maxWidth:1280,maxHeight:900,everyNthFrame:2});
  }
  async function saveFilm(){
    const list=[];
    for(let i=0;i<shots.length;i++){
      const file="frame"+i+".jpg";
      await writeFile(path.join(frames,file),Buffer.from(shots[i].data,"base64"));
      list.push("file '"+file+"'","duration "+Math.max(0.04,((shots[i+1]?.time??Date.now())-shots[i].time)/1000));
    }
    assert.ok(shots.length>5,"Actual interaction frames required");
    list.push("file 'frame"+(shots.length-1)+".jpg'");
    await writeFile(path.join(frames,"frames.txt"),list.join("\n"));
    const stamp=ms=>new Date(Math.max(0,ms)).toISOString().slice(11,23).replace(".",",");
    const subs=captions.map((cap,i)=>[i+1,stamp(cap.time-shots[0].time)+" --> "+stamp((captions[i+1]?.time??Date.now())-shots[0].time),"Synthetic local demo | "+cap.label,""].join("\n")).join("\n");
    await writeFile(path.join(out,"interaction.srt"),subs);
    // Normalize variable viewport sizes before encoding the actual captured frames.
    execFileSync("ffmpeg",["-y","-loglevel","error","-f","concat","-safe","0","-i","frames.txt","-i",path.resolve(out,"interaction.srt"),"-map","0:v","-map","1:s","-c:s","mov_text","-metadata:s:s:0","language=eng","-disposition:s:0","default","-vf","scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1","-pix_fmt","yuv420p","-r","24","-c:v","libx264","-preset","veryfast","-movflags","+faststart",path.resolve(out,"interaction.mp4")],{cwd:frames});
    await rm(frames,{recursive:true,force:true});
  }
  await goto(staff,"/login");await staff.locator("input").first().fill("demo-staff-d2");await staff.locator('input[type="password"]').last().fill("demo-d2-staff");
  const [loginResponse]=await Promise.all([staff.waitForResponse(r=>r.url().endsWith("/api/auth/login")),staff.getByRole("button",{name:/sign in/i}).first().click()]);if(!loginResponse.ok())throw Error("Fixture sign in returned "+loginResponse.status()+" "+await loginResponse.text());await staff.getByRole("link",{name:"Go to the dashboard"}).click();
  await goto(staff,"/dashboard/queue");await staff.screenshot({path:path.join(out,"staff-queue.png")});
  const link=await post(staff,"/api/retailer/links",{shopId:stage.shop_id});assert.equal(link.status,200);
  await goto(retailer,link.data.link.replace(new URL(link.data.link).origin,base.origin));
  await Promise.all([retailer.waitForURL("**/retailer"),retailer.getByRole("button",{name:"Open your bills"}).click()]);
  await goto(retailer,"/retailer?number=STAGE-250");
  await scene(retailer,"Retailer checks the 40,000 taka invoice");
  const confirmButton=retailer.getByRole("button",{name:/40,000 নিশ্চিত করুন|Confirm.*40,000/i});
  const [balanceConfirm]=await Promise.all([retailer.waitForResponse(r=>r.url().endsWith("/api/retailer/confirm")),confirmButton.click()]);assert.equal(balanceConfirm.status(),201,await balanceConfirm.text());await retailer.reload({waitUntil:"networkidle"});
  const widths=[];
  for(const width of [320,360,390,430,768,1024,1280,1440,1920]){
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
  await scene(staff,"Staff sees the 25,000 taka capacity refusal");
  const opening=await reply(()=>staff.getByRole("button",{name:/Start the demo call/}).click());assert.equal(opening.status,200);
  const input=staff.getByRole("textbox",{name:"Type your reply as the retailer"});
  await input.fill("২৫০০০ টাকা "+day);
  const offer=await reply(()=>staff.getByRole("button",{name:"Send",exact:true}).click());assert.ok(offer.data.reply.includes(day));
  await input.fill("জি");const confirmed=await reply(()=>staff.getByRole("button",{name:"Send",exact:true}).click());assert.equal(confirmed.data.action.type,"PROMISE");
  const spoken=await reply(()=>staff.getByRole("button",{name:/Lock a partial promise/}).click());assert.equal(spoken.status,409);
  await staff.getByText(/Exceeds the retailer/).scrollIntoViewIfNeeded();
  await staff.screenshot({path:path.join(out,"capacity-refusal.png")});
  const refused=await post(staff,"/api/promises",{invoiceId:stage.id,amount:25000,promisedDate:day});assert.equal(refused.status,409);assert.deepEqual(refused.data.options,[]);
  await scene(retailer,"Retailer proposes 20,000 taka and confirms the exact date");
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
  await goto(staff,"/dashboard/settlement");
  await scene(staff,"Staff records 5,000 taka and retries after losing the response");
  const cashForm=staff.getByRole("button",{name:"Record cash collected"}).locator("..");
  await staff.getByLabel("Invoice — Cash").selectOption(String(stage.id));
  const amount=cashForm.getByRole("spinbutton");
  const record=cashForm.getByRole("button",{name:"Record cash collected"});
  await amount.fill("5000");
  let lost;
  await staff.route("**/api/payments/cash",async route=>{
    const committed=await route.fetch();
    assert.equal(committed.status(),200);
    lost=await committed.json();
    await route.abort("failed");
  },{times:1});
  await record.click();
  await staff.getByText(/Couldn't reach the server/).waitFor();
  const pending=()=>c.query("SELECT id FROM payments WHERE invoice_id=$1 AND source='CASH' AND NOT matched ORDER BY id",[stage.id]);
  assert.deepEqual((await pending()).rows.map(p=>p.id),[lost.paymentId]);
  async function recordVisible(){
    const [response]=await Promise.all([staff.waitForResponse(r=>r.url().endsWith("/api/payments/cash")),record.click()]);
    assert.equal(response.status(),200,await response.text());
    return response.json();
  }
  const retried=await recordVisible();
  assert.equal(retried.paymentId,lost.paymentId);
  assert.equal(retried.duplicate,true);
  assert.equal((await pending()).rowCount,1);
  await goto(owner,"/dashboard/settlement");
  await scene(owner,"Owner confirms the pending cash declaration");
  const target=owner.locator("div.rounded-xl").filter({has:owner.locator("b").filter({hasText:"STAGE-250"})}).getByRole("button",{name:"Confirm — count it as paid"});
  const [allocation]=await Promise.all([owner.waitForResponse(r=>r.url().endsWith("/api/payments/cash/confirm")),target.click()]);
  const posted={data:await allocation.json()};
  assert.equal(posted.data.remaining,35000,JSON.stringify(posted.data));
  await amount.fill("5000");
  const second=await recordVisible();
  assert.notEqual(second.paymentId,lost.paymentId);
  assert.deepEqual((await pending()).rows.map(p=>p.id),[second.paymentId]);
  await scene(retailer,"35,000 taka remains after allocation");
  await goto(retailer,"/retailer?number=STAGE-250");await retailer.getByText(/35,000/).first().waitFor();await retailer.screenshot({path:path.join(out,"partial-payment.png")});
  await retailer.getByText(/35,000/).first().screenshot({path:path.join(out,"balance-detail.png")});
  const payment=(await c.query("SELECT code FROM agreement_evidence WHERE kind='payment' AND invoice_id=$1",[stage.id])).rows[0];assert.ok(payment);
  await scene(owner,"Owner opens the separate payment receipt");
  await goto(owner,"/receipts/verify?code="+payment.code);await owner.getByText(/Valid receipt/).first().waitFor();
  await scene(retailer,"Retailer pauses further collection");
  await owner.screenshot({path:path.join(out,"payment-receipt.png")});
  await goto(retailer,"/retailer?number=STAGE-250");await retailer.getByRole("button",{name:/এখন দিতে পারব না|I cannot pay now/}).click();await retailer.getByRole("button",{name:/হ্যাঁ, জানান|Yes, tell them/}).click();
  await retailer.getByText(/টাকা চাওয়া বন্ধ|Collection paused/).first().waitFor();
  await retailer.screenshot({path:path.join(out,"hold.png")});
  const blocked=await post(staff,"/api/promises",{invoiceId:stage.id,amount:100,promisedDate:day});assert.equal(blocked.status,409);
  const onDb=(await c.query(`SELECT i.status,(SELECT COUNT(*) FROM confirmations WHERE invoice_id=i.id)::int AS agreed,
    (SELECT COUNT(*) FROM agreement_evidence WHERE invoice_id=i.id AND kind='commitment')::int AS receipts,
    (SELECT COALESCE(SUM(amount),0) FROM allocated_payments WHERE invoice_id=i.id)::int AS paid FROM invoices i WHERE i.id=$1`,[stage.id])).rows[0];
  assert.deepEqual(onDb,{status:"RETAILER_HOLD",agreed:1,receipts:1,paid:5000});
  await scene(staff,"Staff sees the retailer hold in the queue");
  await goto(staff,"/dashboard/queue");
  await staff.getByText(/Collection paused · retailer hold/i).first().scrollIntoViewIfNeeded();
  await staff.screenshot({path:path.join(out,"queue-hold.png")});
  await scene(null,"");
  const workflowSeconds=(Date.now()-started)/1000;
  await saveFilm();
  const matrix=[];
  const routes=[
    [staff, "staff", ["/dashboard","/dashboard/add-records","/dashboard/disputes","/dashboard/ledger","/dashboard/promises","/dashboard/queue","/dashboard/settlement","/admin"]],
    [owner,"owner",["/admin"]],[retailer,"retailer",["/retailer?number=STAGE-250"]],
    [await newPage(1280),"public",["/","/login","/receipts/verify","/receipts/verify?code=INVALID","/retailer","/retailer/link?token=invalid"]]
  ];
  for(const [page,role,paths] of routes){
    for(const route of paths){
      const response=await page.goto(new URL(route,base).href,{waitUntil:"domcontentloaded"});
      for(const width of widths){
        await page.setViewportSize({width,height:900});
        const metrics=await page.evaluate(()=>({viewport:innerWidth,content:document.documentElement.scrollWidth,title:document.title,headings:document.querySelectorAll("h1").length}));
        matrix.push({role,route,width,status:response.status(),...metrics,overflowPx:Math.max(0,metrics.content-width),overflow:metrics.content>width});
      }
      await page.setViewportSize({width:390,height:900});
      await page.screenshot({path:path.join(out,role+"-"+route.replace(/[^a-z0-9]+/gi,"-")+".png")});
    }
  }
  if(process.env.DUEMATE_PROFILE_FILE){
    const workload=[];
    for(const [actor,route] of [[staff,"/dashboard/ledger"],[staff,"/dashboard/settlement"],[retailer,"/retailer?number=STAGE-250"]]){
      async function loadPage(){
        return actor.evaluate(async route=>{
          const response=await fetch(route,{credentials:"same-origin",cache:"no-store"});
          await response.text();
          return {status:response.status,redirected:response.redirected};
        },route);
      }
      assert.deepEqual(await loadPage(),{status:200,redirected:false});
      const samples=[];
      for(let n=0;n<12;n++){
        const from=(await stat(process.env.DUEMATE_PROFILE_FILE)).size,start=performance.now();
        assert.deepEqual(await loadPage(),{status:200,redirected:false});
        samples.push({ms:Math.round(performance.now()-start),queries:(await stat(process.env.DUEMATE_PROFILE_FILE)).size-from});
      }
      assert.ok(samples.every(s=>s.queries>0),route+" "+JSON.stringify(samples));
      const times=samples.map(s=>s.ms).sort((a,b)=>a-b);
      workload.push({route,samples,medianMs:(times[5]+times[6])/2,p95Ms:times[11]});
    }
    await writeFile(path.join(out,"page-profile.json"),JSON.stringify({dataset:"disposable stage fixture",measurement:"sequential authenticated full HTML response, one warmup per route, PostgreSQL client submissions in isolated server",workload},null,2)+"\n");
  }
  await writeFile(path.join(out,"route-matrix.json"),JSON.stringify(matrix,null,2)+"\n");
  const result={dataset:"disposable",day,browser:browser.version(),elapsedSeconds:workflowSeconds,cashRetry:{original:lost.paymentId,retry:retried.paymentId,second:second.paymentId},partialRemaining:posted.data.remaining,browserProposal:spoken.status,widths,invoiceControl:balance.status,capRefusal:refused.status,afterDecline:blocked.status,stage:onDb};
  await writeFile(path.join(out,"rehearsal.json"),JSON.stringify(result,null,2)+"\n");console.log(JSON.stringify(result));
}finally{await browser?.close();if(ownerId)await c.query("UPDATE users SET active=false WHERE id=$1",[ownerId]);await c.end();}
