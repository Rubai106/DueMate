// Disposable duemate_demo DB + built app on 127.0.0.1:3218.
// Runs in GitHub Actions (ci.yml cash-review job) and locally the
// same way. Discard the demo DB after the run.
import { chromium } from "playwright-core";
import { randomUUID, randomBytes, scryptSync } from "node:crypto";
import assert from "node:assert/strict";
import pg from "pg";

const url = new URL(process.env.DATABASE_URL);
assert.equal(url.hostname,"127.0.0.1");
assert.equal(url.pathname,"/duemate_demo");
assert.equal(process.env.DUEMATE_DEMO_DATASET,"true");
const db = new pg.Client({connectionString:url.href});
await db.connect();
// The amount inputs are React-controlled and invoice search is a
// full page navigation, so a fill issued before hydration finishes
// is reset to "" and onChange never fires (the "leaves ৳X" line
// then never renders — flaked CI run #126 while #125 passed on the
// same commit). Refill until the entered amount demonstrably
// registers; the expected text must still appear, so a real
// product bug still fails, just with diagnostics.
async function fillAmount(panel,label,value,expected){
  const input=panel.getByLabel(label);
  await input.waitFor();
  for(let attempt=1;attempt<=10;attempt++){
    await input.fill(value);
    try{
      await panel.getByText(expected).first().waitFor({timeout:3000});
      return;
    }catch{ /* input may have been reset by hydration; refill */ }
  }
  throw new Error(`Amount ${value} never registered: input value=${JSON.stringify(await input.inputValue())}, panel text=${JSON.stringify((await panel.innerText()).slice(0,500))}`);
}
let browser;
try {
  assert.equal((await db.query("SELECT disposable FROM dataset_settings")).rows[0].disposable,true);
  const tenant=(await db.query("INSERT INTO distributors(name) VALUES('Synthetic field route') RETURNING id")).rows[0].id;
  const shop=(await db.query("INSERT INTO shops(name,phone,weekly_cap,distributor_id) VALUES('Test cash shop','01710000980',50000,$1) RETURNING id",[tenant])).rows[0].id;
  await db.query(`INSERT INTO invoices(shop_id,number,amount,due_date)
    SELECT $1,'FIELD-'||n,5000,current_date+n FROM generate_series(1,2000) n`,[shop]);
  await db.query("INSERT INTO payments(shop_id,amount,matched,source,reference) VALUES($1,1200,true,'CASH','Test ledger')",[shop]);
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||"/usr/bin/chromium"});
  for(const role of ["accountant","admin"]){
    const salt=randomBytes(16), password=randomUUID(), username="cash-"+randomUUID();
    await db.query("INSERT INTO users(username,password_hash,role,distributor_id,password_changed_at) VALUES($1,$2,$3,$4,now())",
      [username,salt.toString("hex")+":"+scryptSync(password,salt,64).toString("hex"),role,tenant]);
    const page=await browser.newPage({baseURL:"http://127.0.0.1:3218"});
    await page.route("**/*",r=>new URL(r.request().url()).origin==="http://127.0.0.1:3218"?r.continue():r.abort());
    page.setDefaultTimeout(10000);
    await page.goto("/login");
    await page.locator("input").first().fill(username);
    await page.locator('input[type="password"]').last().fill(password);
    const [res]=await Promise.all([page.waitForResponse(r=>r.url().endsWith("/api/auth/login")),
      page.getByRole("button",{name:/sign in/i}).first().click()]);
    assert.equal(res.status(),200);
    await page.waitForURL(u=>!u.pathname.startsWith("/login"));
    await page.goto("/dashboard/settlement");
    const panel=page.getByRole("region",{name:"Cash allocation"});
    await panel.getByRole("link",{name:/Review/}).first().click();
    await panel.getByText(/Showing 30 of 2000/).waitFor();
    await panel.getByLabel("Find invoice by number").fill("FIELD-2000");
    await panel.getByRole("button",{name:"Search invoices"}).click();
    await fillAmount(panel,/Amount for FIELD-2000/,"1200",/3,800/);
    const apply=panel.getByRole("button",{name:"Apply confirmed cash"});
    if(role==="accountant"){
      assert.equal(await apply.count(),0);
      await page.close();
      continue;
    }
    for(const width of [1440,1280,1024,768,430,390,360]){
      await page.setViewportSize({width,height:850});
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth+1),String(width));
    }
    await panel.getByLabel("Reason or ledger reference").fill("book 239");
    await page.keyboard.press("Tab");
    assert.ok(await apply.evaluate(b=>b===document.activeElement));
    await page.keyboard.press("Enter");
    await panel.getByText(/No confirmed cash waiting/).waitFor();
    await panel.getByRole("link",{name:/Verify receipt/}).click();
    await page.getByText(/Valid receipt/).first().waitFor();
    assert.equal(Number((await db.query("SELECT collectible FROM invoice_financial_state WHERE shop_id=$1 AND number='FIELD-2000'",[shop])).rows[0].collectible),3800);
    console.log("Accountant preview, owner keyboard allocation, seven widths, receipt and balance passed");
    // Split allocation (v0.22.3): one ৳10,000 receipt across two
    // invoices found by separate searches, remainder left over.
    await db.query("INSERT INTO payments(shop_id,amount,matched,source,reference) VALUES($1,10000,true,'CASH','Split ledger')",[shop]);
    await page.goto("/dashboard/settlement");
    const splitPanel=page.getByRole("region",{name:"Cash allocation"});
    await splitPanel.getByRole("link",{name:/Review/}).first().click();
    await splitPanel.getByLabel("Find invoice by number").fill("FIELD-1999");
    await splitPanel.getByRole("button",{name:"Search invoices"}).click();
    await fillAmount(splitPanel,/Amount for FIELD-1999/,"4000",/1,000/);
    await splitPanel.getByLabel("Find invoice by number").fill("FIELD-1998");
    await splitPanel.getByRole("button",{name:"Search invoices"}).click();
    await fillAmount(splitPanel,/Amount for FIELD-1998/,"3500",/1,500/);
    await splitPanel.getByText(/remainder unallocated/).waitFor();
    await splitPanel.getByText(/2,500/).first().waitFor();
    await splitPanel.getByLabel("Reason or ledger reference").fill("split book 7");
    await splitPanel.getByRole("button",{name:"Apply confirmed cash"}).click();
    await splitPanel.getByText(/2,500.*remains unallocated|remains unallocated/).waitFor();
    assert.equal(Number((await db.query("SELECT collectible FROM invoice_financial_state WHERE shop_id=$1 AND number='FIELD-1999'",[shop])).rows[0].collectible),1000);
    assert.equal(Number((await db.query("SELECT collectible FROM invoice_financial_state WHERE shop_id=$1 AND number='FIELD-1998'",[shop])).rows[0].collectible),1500);
    await page.goto("/dashboard/settlement");
    await page.getByRole("region",{name:"Cash allocation"}).getByText(/2,500 unallocated/).waitFor();
    const allocation=(await db.query("SELECT p.id FROM allocated_payments p JOIN invoices i ON i.id=p.invoice_id WHERE i.shop_id=$1 AND i.number='FIELD-1999'",[shop])).rows[0];
    const reversed=await page.evaluate(async paymentId=>{
      const token=document.cookie.split("; ").find(v=>v.startsWith("duemate_csrf="))?.split("=")[1];
      return (await fetch("/api/payments/reverse",{method:"POST",headers:{"Content-Type":"application/json","x-csrf-token":token},body:JSON.stringify({paymentId,reason:"Synthetic correction"})})).status;
    },allocation.id);
    assert.equal(reversed,200);
    const balances=(await db.query("SELECT accounting_remainder::int AS remaining,status FROM invoice_financial_state WHERE shop_id=$1 AND number IN ('FIELD-1999','FIELD-1998') ORDER BY number",[shop])).rows;
    assert.deepEqual(balances,[{remaining:1500,status:"OPEN"},{remaining:5000,status:"ALLOCATION_REVIEW"}]);
    console.log("Split allocation across two invoices with remainder passed");
    console.log("Owner reversal restored one invoice, preserved the other and paused collection");
  }
} finally {
  await browser?.close();
  await db.end();
}
