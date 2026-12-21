// Historical RC3 check — superseded by journeys-0260/uiux-check-0270 for gating.
// Env: BASE, OUT, CHROME, ADMIN_PW.
// Browser acceptance for the historical reconciliation flow + 320px overflow probe.
import {chromium} from "playwright-core";
import {writeFileSync} from "node:fs";
const base=process.env.BASE??"http://127.0.0.1:3432", out=process.env.OUT??"docs/evidence/browser-check-rc3", log=[];
const pw=process.env.ADMIN_PW;
const save=()=>writeFileSync(out+"/browser-check.json",JSON.stringify(log,null,1));
process.on("uncaughtException",e=>{log.push({check:"ERROR",error:String(e).slice(0,400)});save();process.exit(1);});
const browser=await chromium.launch({executablePath:process.env.CHROME??"/usr/bin/google-chrome",headless:true});
async function login(user,pass,w){
  const ctx=await browser.newContext({viewport:{width:w,height:900},reducedMotion:"reduce"});
  await ctx.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  const p=await ctx.newPage();p.setDefaultTimeout(15000);
  const errs=[];p.on("response",r=>r.status()===404&&errs.push("404 "+new URL(r.url()).pathname));p.on("pageerror",e=>errs.push(String(e)));p.on("console",m=>m.type()==="error"&&errs.push(m.text()));
  await p.goto(base+"/login",{waitUntil:"networkidle"});
  await p.fill("input[autocomplete=username]",user);await p.fill("input[autocomplete=current-password]",pass);
  const [resp]=await Promise.all([p.waitForResponse(r=>r.url().includes("/api/auth/login")),p.locator("input[autocomplete=current-password]").press("Enter")]);
  if(resp.status()!==200) throw Error("login "+user+" -> "+resp.status()+" "+await resp.text());
  await p.waitForTimeout(500);
  return {p,errs};
}
// 1. 320px overflow probe on staff routes
const {p:staff}=await login("demo-staff-d1","demo-d1-staff",320);
for(const route of ["/dashboard","/dashboard/ledger","/dashboard/queue","/dashboard/settlement","/dashboard/disputes"]){
  await staff.goto(base+route,{waitUntil:"networkidle"});
  const m=await staff.evaluate(()=>{const vw=document.documentElement.clientWidth;const off=[];
    for(const el of document.querySelectorAll("body *")){const r=el.getBoundingClientRect();if(r.right>vw+0.01&&r.width>0)off.push({tag:el.tagName,cls:String(el.className).slice(0,90),right:+r.right.toFixed(2)});}
    return {inner:innerWidth,client:vw,scroll:document.documentElement.scrollWidth,h1:document.querySelectorAll("h1").length,lang:document.documentElement.lang,offenders:off.slice(0,6)};});
  log.push({check:"overflow320",route,...m});save();
}
// 2. Owner reconciliation journey
const {p:o,errs}=await login("admin",pw,1280);
await o.goto(base+"/dashboard/settlement",{waitUntil:"networkidle"});
const sec=o.locator("section[aria-label='Historical payment review']");
const item=sec.locator("details",{hasText:process.env.TARGET||"HIST-DEMO"}).last();
await item.locator("summary").click();
await item.locator("select[name=decision]").selectOption("nonoperational");
await item.locator("input[name=support]").fill("Stripe preview checkout, never real money");
await item.getByRole("button",{name:"Record owner decision"}).click();
const form=o.locator(`form[aria-label='Reconcile invoice ${process.env.TARGET||"HIST-DEMO"}']`);
await form.waitFor();
await form.locator("select[name=decision]").selectOption("write_off");
const effect=await form.locator("[role=note]").innerText();
await form.locator("input[name=reason]").fill("Retailer paid in person in 2025; owner keeps invoice settled");
await form.screenshot({path:out+"/screens/reconcile-form-1280.png"});
await form.getByRole("button",{name:"Record reconciliation"}).click();
await form.waitFor({state:"detached"});
await o.screenshot({path:out+"/screens/settlement-after-reconcile-1280.png",fullPage:false});
log.push({check:"owner-reconcile",effectText:effect,consoleErrors:errs});save();
// 3. Staff cannot call the reconcile endpoint
const st=await staff.evaluate(async()=>{const t=document.cookie.split("; ").find(v=>v.startsWith("duemate_csrf="))?.split("=")[1];
  const r=await fetch("/api/payments/history/reconcile",{method:"POST",headers:{"Content-Type":"application/json","x-csrf-token":t},body:JSON.stringify({invoiceId:1,decision:"reopen",reason:"staff attempt"})});return r.status;});
log.push({check:"staff-reconcile-denied",status:st});
// 4. Mobile render of settlement after reconcile
const {p:m}=await login("admin",pw,360);
await m.goto(base+"/dashboard/settlement",{waitUntil:"networkidle"});
log.push({check:"settlement360",scroll:await m.evaluate(()=>document.documentElement.scrollWidth)});
await m.screenshot({path:out+"/screens/settlement-360.png"});
writeFileSync(out+"/browser-check.json",JSON.stringify(log,null,1));
console.log(JSON.stringify(log,null,1));
await browser.close();
