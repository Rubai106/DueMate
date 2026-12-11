import {randomBytes,randomUUID,scryptSync} from "node:crypto";
import {writeFile} from "node:fs/promises";
import assert from "node:assert/strict";
import pg from "pg";
import {chromium} from "playwright-core";
const url=new URL(process.env.DATABASE_URL), base=new URL(process.env.DUEMATE_REHEARSAL_URL);
assert.ok(["localhost","127.0.0.1"].includes(url.hostname)&&url.pathname.endsWith("_demo"));
assert.ok(["localhost","127.0.0.1"].includes(base.hostname));
const db=new pg.Client({connectionString:url.href});await db.connect();
let browser,ownerId;
try{
  assert.equal((await db.query("SELECT disposable FROM dataset_settings")).rows[0].disposable,true);
  const item=(await db.query("SELECT h.id,h.snapshot,h.invoice_id,h.tenant_id,h.payment_id FROM historical_cases h JOIN invoices i ON i.id=h.invoice_id WHERE i.number='RECOVERY-HISTORY'")).rows[0];
  assert.ok(item,"Run the recovery fixture first");
  const original=(await db.query("SELECT * FROM payments WHERE id=$1",[item.payment_id])).rows[0];
  const login="history-"+randomUUID(),password=randomUUID(),salt=randomBytes(16);
  ownerId=(await db.query("INSERT INTO users(username,password_hash,role,distributor_id,password_changed_at) VALUES($1,$2,'admin',$3,now()) RETURNING id",[login,salt.toString("hex")+":"+scryptSync(password,salt,64).toString("hex"),item.tenant_id])).rows[0].id;
  browser=await chromium.launch({executablePath:process.env.DUEMATE_BROWSER||(process.platform==="win32"?"C:/Program Files/Google/Chrome/Application/chrome.exe":"/usr/bin/google-chrome"),headless:true});
  const page=await browser.newPage();
  await page.route("**/*",r=>new URL(r.request().url()).origin===base.origin?r.continue():r.abort());
  await page.goto(new URL("/login",base).href);
  await page.locator("input").first().fill(login);await page.locator('input[type=password]').last().fill(password);
  await Promise.all([page.waitForResponse(r=>r.url().endsWith("/api/auth/login")),page.getByRole("button",{name:/sign in/i}).first().click()]);
  await page.goto(new URL("/dashboard/settlement",base).href);
  const row=page.locator("details").filter({has:page.locator("summary").filter({hasText:"RECOVERY-HISTORY"})});
  await row.locator("summary").click();
  async function decide(value,reason){
    await row.getByLabel("Review decision").selectOption(value);
    await row.getByLabel("Evidence reference or reversal reason").fill(reason);
    if(value==="substantiated")await row.getByLabel("Provider transaction ID").fill("RECOVERY-LOCAL-1000");
    const [resp]=await Promise.all([page.waitForResponse(r=>r.url().endsWith("/api/payments/history")),row.getByRole("button").click()]);
    assert.equal(resp.status(),200,await resp.text());
    await row.locator("summary").filter({hasText:value==="reverse"?"pending":"substantiated"}).waitFor();
    return (await db.query("SELECT stored_status,status,allocated_total::int AS allocated,collectible::int AS collectible FROM invoice_financial_state WHERE id=$1",[item.invoice_id])).rows[0];
  }
  const posted=await decide("substantiated","Synthetic local statement verified");
  assert.equal(posted.allocated,1000);
  await row.screenshot({path:"CONGRESS/rc2/evidence/history-owner.png"});
  const reversed=await decide("reverse","Synthetic local correction withdrawn");
  assert.equal(reversed.allocated,0);assert.equal(reversed.collectible,0);assert.equal(reversed.status,"HISTORICAL_REVIEW");
  assert.deepEqual((await db.query("SELECT * FROM payments WHERE id=$1",[item.payment_id])).rows[0],original);
  await writeFile("CONGRESS/rc2/evidence/history-browser.json",JSON.stringify({fixture:"disposable bKash review",originalUnchanged:true,posted,reversed},null,2)+"\n");
}finally{await browser?.close();if(ownerId)await db.query("UPDATE users SET active=false WHERE id=$1",[ownerId]);await db.end();}
