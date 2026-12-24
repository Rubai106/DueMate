// Real interaction browser check (not render smoke): at mobile
// (390px) and desktop (1440px) it drives the actual UI forms —
// login, Add shop, Add invoice, Settlement cash record + owner
// confirm, the workspace-export link on /dashboard/business, the
// partner page, and a platform-admin plan assign + restore in
// /admin — and asserts the server responses and visible results.
//
//   DUEMATE_BROWSER_TEST_DISPOSABLE=true \
//   DATABASE_URL=postgres://...@127.0.0.1:5432/duemate_demo \
//   BASE_URL=http://127.0.0.1:3220 \
//   CHROME=/usr/bin/google-chrome \
//   node scripts/browser-check-interactions.mjs
//
// SAFETY: this script WRITES (synthetic workspace, shop, invoice,
// cash payment, plan assignments). It refuses to run (exit 2)
// unless DUEMATE_BROWSER_TEST_DISPOSABLE=true, DATABASE_URL points
// at a local database named exactly duemate_demo, and that
// database's dataset_settings row is marked disposable — the same
// disposable-demo guard as scripts/cash-review.mjs. Discard the
// demo database after the run; never point it at real data.
//
// Env:
//   DUEMATE_BROWSER_TEST_DISPOSABLE  must be "true" (required)
//   DATABASE_URL   local duemate_demo Postgres (required; used only
//                  to seed synthetic accounts and verify results)
//   BASE_URL       app origin (default http://127.0.0.1:3220;
//                  BASE also accepted)
//   CHROME         Chrome/Chromium executable
//                  (CHROMIUM_PATH also accepted; default
//                  /usr/bin/google-chrome)
//   OUT            optional directory for a JSON report
//
// Exit 0 = every check passed; 1 = at least one check failed;
// 2 = could not run (guard refused / browser launch failure).
//
// Private-address webhook rejection: registering
// https://[::ffff:7f00:1]/hook (IPv4-mapped loopback) is asserted
// to be REJECTED with a validation error. This was fixed in
// v0.23.4 (lib/ip-safety.ts group-based predicate, shared by
// registration and send time); the check is a regression guard.
// If the endpoint is ever created again, the script deletes the
// row so no private endpoint is left behind.
import { chromium } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { randomBytes, randomUUID, scryptSync } from "node:crypto";
import pg from "pg";

// --- Disposable-demo guard (before anything touches the app/DB) ---
if (process.env.DUEMATE_BROWSER_TEST_DISPOSABLE !== "true") {
  console.error(
    "Refusing to run: set DUEMATE_BROWSER_TEST_DISPOSABLE=true to confirm " +
      "the target is a disposable demo database. This check writes data."
  );
  process.exit(2);
}
const databaseUrl = process.env.DATABASE_URL ?? "";
let dbUrl;
try {
  dbUrl = new URL(databaseUrl);
} catch {
  console.error("Refusing to run: DATABASE_URL is required and must be a valid URL.");
  process.exit(2);
}
if (!["127.0.0.1", "localhost"].includes(dbUrl.hostname) || dbUrl.pathname !== "/duemate_demo") {
  console.error(
    "Refusing to run: DATABASE_URL must point at a local database named " +
      `exactly duemate_demo (got host=${dbUrl.hostname} db=${dbUrl.pathname}).`
  );
  process.exit(2);
}

const base = (process.env.BASE_URL ?? process.env.BASE ?? "http://127.0.0.1:3220").replace(/\/$/, "");
const out = process.env.OUT ?? "";
if (out) mkdirSync(out, { recursive: true });

const log = [];
let failures = 0;
const record = (check, ok, detail = {}) => {
  log.push({ check, ok, ...detail });
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} ${check}${ok ? "" : " " + JSON.stringify(detail)}`);
  if (out) writeFileSync(path.join(out, "browser-check-interactions.json"), JSON.stringify(log, null, 1));
};
// Run one named step; a throw is a recorded failure, not a crash,
// so later independent steps still get their verdict.
async function step(name, fn) {
  try {
    const detail = (await fn()) ?? {};
    record(name, true, detail);
    return true;
  } catch (e) {
    record(name, false, { error: String(e?.message ?? e).slice(0, 400) });
    return false;
  }
}
function assert(cond, message) {
  if (!cond) throw new Error(message);
}

const db = new pg.Client({ connectionString: dbUrl.href });
await db.connect();
try {
  const disposable = (await db.query("SELECT disposable FROM dataset_settings")).rows[0]?.disposable;
  if (disposable !== true) {
    console.error("Refusing to run: dataset_settings.disposable is not true in duemate_demo.");
    process.exit(2);
  }
} catch (e) {
  console.error(`Refusing to run: cannot verify disposable sample dataset: ${e.message}`);
  process.exit(2);
}

let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROME ?? process.env.CHROMIUM_PATH ?? "/usr/bin/google-chrome",
    headless: true,
  });
} catch (e) {
  console.error(`browser launch failed: ${e.message}`);
  await db.end();
  process.exit(2);
}

// Seed one synthetic account directly (like cash-review.mjs): the
// interactions under test are the UI flows after sign-in, and the
// disposable DB has no published-password accounts to reuse.
async function seedUser({ distributorId, role, platformAdmin = false }) {
  const username = `browser-${randomUUID()}`;
  const password = randomBytes(18).toString("hex");
  const salt = randomBytes(16);
  const hash = `${salt.toString("hex")}:${scryptSync(password, salt, 64).toString("hex")}`;
  await db.query(
    `INSERT INTO users(username,password_hash,role,distributor_id,password_changed_at,is_platform_admin)
     VALUES($1,$2,$3,$4,now(),$5)`,
    [username, hash, role, distributorId, platformAdmin]
  );
  return { username, password };
}

async function newPage(width, height) {
  const ctx = await browser.newContext({
    viewport: { width, height },
    reducedMotion: "reduce",
    acceptDownloads: true,
  });
  // Nothing leaves the app origin (fonts/CDN are self-hosted; any
  // other request is aborted rather than followed).
  await ctx.route("**/*", (r) => (new URL(r.request().url()).origin === base ? r.continue() : r.abort()));
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && !/status of 4\d\d/.test(m.text()) && errors.push(m.text()));
  return { ctx, page, errors };
}

// React-controlled inputs reset a fill issued before hydration
// (cash-review.mjs hit this in CI): refill until the value sticks
// and, when given, the submit button enables.
async function fillControlled(input, value, button) {
  await input.waitFor();
  for (let attempt = 1; attempt <= 10; attempt++) {
    await input.fill(value);
    const stuck = (await input.inputValue().catch(() => "")) === value;
    const enabled = !button || (await button.isEnabled().catch(() => false));
    if (stuck && enabled) return;
    await input.page().waitForTimeout(300);
  }
  throw new Error(`input never accepted value (now ${JSON.stringify(await input.inputValue().catch(() => "?"))})`);
}

// Click a submit control and wait for its API response. If the
// click landed before hydration (native form submit, no fetch),
// reload and let the caller refill via `prepare` and retry.
async function submitAndWait(page, { urlPart, method = "POST", prepare, click }) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    await prepare();
    try {
      const [resp] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes(urlPart) && r.request().method() === method,
          { timeout: 8000 }
        ),
        click(),
      ]);
      return resp;
    } catch (e) {
      lastError = e;
      await page.reload({ waitUntil: "networkidle" }).catch(() => {});
    }
  }
  throw new Error(`no ${method} ${urlPart} response after 3 attempts: ${String(lastError?.message ?? lastError).slice(0, 200)}`);
}

async function signIn(page, { username, password }) {
  await page.goto(base + "/login", { waitUntil: "networkidle" });
  const userInput = page.locator("input[autocomplete=username]");
  const passInput = page.locator("input[autocomplete=current-password]");
  const button = page.getByRole("button", { name: "Sign in", exact: true });
  await fillControlled(userInput, username);
  await fillControlled(passInput, password, button);
  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/auth/login") && r.request().method() === "POST"),
    button.click(),
  ]);
  assert(resp.status() === 200, `login answered HTTP ${resp.status()}`);
  await page.waitForURL((u) => !u.pathname.startsWith("/login")); // v0.28.0: sign-in opens the dashboard by itself
  return { status: resp.status() };
}

const suffix = `${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;
// One platform admin for the /admin plan flow (own workspace, like
// the bootstrap admin); each viewport gets its own synthetic
// workspace + owner so the two widths never share records.
const platformDistributorId = (
  await db.query("INSERT INTO distributors(name) VALUES($1) RETURNING id", [`Browser platform ${suffix}`])
).rows[0].id;
const platformAdmin = await seedUser({
  distributorId: platformDistributorId,
  role: "admin",
  platformAdmin: true,
});
const planRows = (await db.query("SELECT id, code, name FROM plans ORDER BY id")).rows;
const trialPlan = planRows.find((p) => p.code === "trial");
const otherPlan = planRows.find((p) => p.code !== "trial");
assert(trialPlan && otherPlan, `expected trial + another seeded plan, got ${JSON.stringify(planRows)}`);

for (const { width, height, label } of [
  { width: 390, height: 844, label: "mobile-390" },
  { width: 1440, height: 900, label: "desktop-1440" },
]) {
  const workspaceName = `Browser WS ${label} ${suffix}`;
  const shopName = `Browser Shop ${label} ${suffix}`;
  const invoiceNumber = `BR-${label === "mobile-390" ? "M" : "D"}-${suffix}`.toUpperCase();
  const distributorId = (
    await db.query("INSERT INTO distributors(name) VALUES($1) RETURNING id", [workspaceName])
  ).rows[0].id;
  const owner = await seedUser({ distributorId, role: "admin" });

  const { ctx, page, errors } = await newPage(width, height);
  try {
    await step(`login form ${label}`, () => signIn(page, owner));

    // --- Create shop via the Add Records UI form ---
    await step(`create shop via UI ${label}`, async () => {
      await page.goto(base + "/dashboard/add-records", { waitUntil: "networkidle" });
      await page.getByRole("button", { name: /^New shop/ }).click();
      const form = page.locator("form", { has: page.getByRole("button", { name: "Add shop", exact: true }) });
      const resp = await submitAndWait(page, {
        urlPart: "/api/shops",
        prepare: async () => {
          await form.locator('input[name="name"]').fill(shopName);
          await form.locator('input[name="phone"]').fill("01710000981");
          await form.locator('input[name="weeklyCap"]').fill("50000");
        },
        click: () => form.getByRole("button", { name: "Add shop", exact: true }).click(),
      });
      const body = await resp.json().catch(() => ({}));
      assert(resp.ok(), `POST /api/shops answered HTTP ${resp.status()}: ${JSON.stringify(body).slice(0, 200)}`);
      // router.refresh() must surface the new shop in the invoice
      // form's shop picker without a manual reload.
      await page.waitForFunction(
        (name) => [...document.querySelectorAll('select[name="shopId"] option')].some((o) => o.textContent.trim().startsWith(name)),
        shopName,
        { timeout: 10000 }
      );
      return { status: resp.status(), shop: shopName };
    });

    // --- Create invoice via the Add Records UI form ---
    const dueDate = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
    await step(`create invoice via UI ${label}`, async () => {
      if (!page.url().includes("/dashboard/add-records")) {
        await page.goto(base + "/dashboard/add-records", { waitUntil: "networkidle" });
      }
      await page.getByRole("button", { name: /^One bill/ }).click();
      const form = page.locator("form", { has: page.getByRole("button", { name: "Add invoice", exact: true }) });
      const resp = await submitAndWait(page, {
        urlPart: "/api/invoices",
        prepare: async () => {
          const shopId = await form.locator('select[name="shopId"]').evaluate((sel, name) => {
            const opt = [...sel.options].find((o) => o.textContent.trim().startsWith(name));
            return opt?.value ?? "";
          }, shopName);
          assert(shopId, `shop ${shopName} not offered in invoice form`);
          await form.locator('select[name="shopId"]').selectOption(shopId);
          await form.locator('input[name="number"]').fill(invoiceNumber);
          await form.locator('input[name="amount"]').fill("1000");
          await fillControlled(form.getByLabel("Due date"), dueDate);
        },
        click: () => form.getByRole("button", { name: "Add invoice", exact: true }).click(),
      });
      const body = await resp.json().catch(() => ({}));
      assert(resp.ok(), `POST /api/invoices answered HTTP ${resp.status()}: ${JSON.stringify(body).slice(0, 200)}`);
      const row = (
        await db.query("SELECT number, amount FROM invoices WHERE distributor_id=$1 AND number=$2", [
          distributorId,
          invoiceNumber,
        ])
      ).rows[0];
      assert(row && Number(row.amount) === 1000, `invoice not in DB: ${JSON.stringify(row)}`);
      return { status: resp.status(), invoice: invoiceNumber, dueDate };
    });

    // --- Record cash, then owner-confirm it, in Settlement ---
    await step(`record + confirm cash via UI ${label}`, async () => {
      await page.goto(base + "/dashboard/settlement", { waitUntil: "networkidle" });
      const invoiceSelect = page.getByLabel("Which bill?");
      await invoiceSelect.waitFor();
      const invoiceId = await invoiceSelect.evaluate((sel, number) => {
        const opt = [...sel.options].find((o) => o.textContent.includes(number));
        return opt?.value ?? "";
      }, invoiceNumber);
      assert(invoiceId, `invoice ${invoiceNumber} not offered in Settlement cash picker`);
      await invoiceSelect.selectOption(invoiceId);
      const amount = page.getByLabel("Cash amount in taka");
      const recordBtn = page.getByRole("button", { name: "Record cash collected", exact: true });
      const resp = await submitAndWait(page, {
        urlPart: "/api/payments/cash",
        prepare: async () => {
          await invoiceSelect.selectOption(invoiceId).catch(() => {});
          await fillControlled(amount, "400", recordBtn);
        },
        click: () => recordBtn.click(),
      });
      assert(resp.ok(), `POST /api/payments/cash answered HTTP ${resp.status()}`);
      await page.getByText(/waiting for the owner to confirm/i).first().waitFor();

      // Pending card for this shop, with the owner confirm button
      // (this session is the workspace owner/admin; the synthetic
      // workspace has exactly one pending cash item).
      await page.getByText(`${shopName} · ${invoiceNumber}`).first().waitFor();
      const confirmBtn = page.getByRole("button", { name: "Confirm — count it as paid", exact: true });
      await confirmBtn.waitFor();
      const [confirmResp] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes("/api/payments/cash/confirm") && r.request().method() === "POST"
        ),
        confirmBtn.click(),
      ]);
      const confirmBody = await confirmResp.json().catch(() => ({}));
      assert(
        confirmResp.ok(),
        `POST /api/payments/cash/confirm answered HTTP ${confirmResp.status()}: ${JSON.stringify(confirmBody).slice(0, 200)}`
      );
      await page.getByText(/Confirmed\. .*still outstanding/i).first().waitFor();
      const payment = (
        await db.query(
          `SELECT p.amount, p.matched FROM payments p JOIN invoices i ON i.id=p.invoice_id
           WHERE i.distributor_id=$1 AND i.number=$2 ORDER BY p.id DESC LIMIT 1`,
          [distributorId, invoiceNumber]
        )
      ).rows[0];
      assert(
        payment && Number(payment.amount) === 400 && payment.matched === true,
        `confirmed cash not matched in DB: ${JSON.stringify(payment)}`
      );
      return { recorded: resp.status(), confirmed: confirmResp.status(), remaining: confirmBody.remaining };
    });

    // --- Workspace export download trigger (business page link) ---
    // The route answers inline JSON ({manifest, files}), not an
    // attachment, so clicking navigates to the JSON document; the
    // check asserts the response the click triggers and that the
    // export actually contains this run's shop + invoice.
    await step(`workspace export trigger ${label}`, async () => {
      await page.goto(base + "/dashboard/business", { waitUntil: "networkidle" });
      const link = page.getByRole("link", { name: /Download complete workspace export/ });
      await link.waitFor();
      const [resp] = await Promise.all([
        page.waitForResponse((r) => r.url().includes("/api/export/workspace")),
        link.click(),
      ]);
      assert(resp.status() === 200, `GET /api/export/workspace answered HTTP ${resp.status()}`);
      const body = await resp.json();
      assert(body.manifest && body.files, "export has no manifest/files");
      // files is a map of "<table>.json" -> JSON string of rows.
      const shops = JSON.parse(body.files["shops.json"] ?? "[]");
      const invoices = JSON.parse(body.files["invoices.json"] ?? "[]");
      assert(shops.some((s) => s.name === shopName), "export does not contain the created shop");
      assert(invoices.some((i) => i.number === invoiceNumber), "export does not contain the created invoice");
      await page.goto(base + "/dashboard/business", { waitUntil: "networkidle" });
      return { status: resp.status(), tables: Object.keys(body.files).length };
    });

    // --- Partner page + private-webhook registration attempt ---
    // /dashboard/partner is read-only by design (no form): endpoint
    // registration is the owner API. The attempt is therefore made
    // with a browser fetch from the partner page itself, so it
    // carries the real owner session + CSRF cookie, and the page is
    // then reloaded to prove nothing was registered.
    await step(`partner page interaction ${label}`, async () => {
      await page.goto(base + "/dashboard/partner", { waitUntil: "networkidle" });
      await page.getByRole("heading", { name: "Partner API & webhooks" }).waitFor();
      for (const section of ["API keys", "Webhook endpoints", "Recent deliveries"]) {
        await page.getByRole("heading", { name: section, exact: true }).waitFor();
      }
      return { url: page.url() };
    });

    await step(`webhook private IPv6 rejected ${label}`, async () => {
      const attempt = await page.evaluate(async () => {
        const token = document.cookie
          .split(";")
          .map((s) => s.trim())
          .find((s) => s.startsWith("duemate_csrf="))
          ?.slice("duemate_csrf=".length);
        const res = await fetch("/api/partner/v1/webhooks", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { "x-csrf-token": token } : {}),
          },
          body: JSON.stringify({
            url: "https://[::ffff:7f00:1]/hook",
            events: ["invoice.created"],
          }),
        });
        return { status: res.status, body: await res.json().catch(() => ({})) };
      });
      if (attempt.status === 201 && attempt.body?.id) {
        // Unfixed build accepted a private endpoint: remove the row
        // so the disposable DB is not left holding it, then fail.
        await db.query("DELETE FROM webhook_endpoints WHERE id=$1 AND distributor_id=$2", [
          attempt.body.id,
          distributorId,
        ]);
        throw new Error(
          `private IPv6 webhook was ACCEPTED (HTTP 201, endpoint ${attempt.body.id}, row deleted by script) — ` +
            "validateWebhookUrl does not yet reject IPv4-mapped loopback"
        );
      }
      assert(
        attempt.status === 400,
        `expected HTTP 400 validation rejection, got HTTP ${attempt.status}: ${JSON.stringify(attempt.body).slice(0, 200)}`
      );
      assert(
        /private|loopback|local|public|not allowed|must not/i.test(String(attempt.body?.error ?? "")),
        `rejection message does not explain the address is not allowed: ${JSON.stringify(attempt.body).slice(0, 200)}`
      );
      await page.reload({ waitUntil: "networkidle" });
      const text = await page.locator("body").innerText();
      assert(!text.includes("::ffff:7f00:1"), "partner page lists the rejected private endpoint");
      return { status: attempt.status, error: attempt.body.error };
    });

    record(`no page errors ${label}`, errors.length === 0, { errors: errors.slice(0, 5) });
  } catch (e) {
    record(`run ${label}`, false, { error: String(e?.message ?? e).slice(0, 300) });
  } finally {
    await ctx.close();
  }

  // --- Plan change in /admin: assign another plan, then restore ---
  // Platform-admin session (WorkspaceConsole renders only for it).
  // The synthetic workspace starts on the implicit trial plan (no
  // workspace_plans row); restore assigns Trial explicitly.
  const admin = await newPage(width, height);
  try {
    await step(`admin login + plan assign/restore ${label}`, async () => {
      await signIn(admin.page, platformAdmin);
      await admin.page.goto(base + "/admin", { waitUntil: "networkidle" });
      const select = admin.page.getByLabel(`Plan for ${workspaceName}`, { exact: true });
      await select.waitFor();
      const assignBtn = select
        .locator("xpath=..")
        .getByRole("button", { name: "Assign plan", exact: true });

      async function assign(plan, expectText) {
        await select.selectOption(String(plan.id));
        const [resp] = await Promise.all([
          admin.page.waitForResponse(
            (r) =>
              r.url().includes(`/api/platform/workspaces/${distributorId}/plan`) &&
              r.request().method() === "POST"
          ),
          assignBtn.click(),
        ]);
        const body = await resp.json().catch(() => ({}));
        assert(resp.ok(), `assign ${plan.code} answered HTTP ${resp.status()}: ${JSON.stringify(body).slice(0, 200)}`);
        await admin.page.getByText(expectText).waitFor();
      }

      await assign(otherPlan, new RegExp(`${workspaceName} is now on`));
      const mid = (
        await db.query(
          `SELECT p.code FROM workspace_plans wp JOIN plans p ON p.id=wp.plan_id WHERE wp.distributor_id=$1`,
          [distributorId]
        )
      ).rows[0];
      assert(mid?.code === otherPlan.code, `plan after assign is ${mid?.code}, expected ${otherPlan.code}`);

      await assign(trialPlan, new RegExp(`${workspaceName} is now on ${trialPlan.name}`));
      const restored = (
        await db.query(
          `SELECT p.code FROM workspace_plans wp JOIN plans p ON p.id=wp.plan_id WHERE wp.distributor_id=$1`,
          [distributorId]
        )
      ).rows[0];
      assert(restored?.code === "trial", `plan after restore is ${restored?.code}, expected trial`);
      return { assigned: otherPlan.code, restored: restored.code };
    });
    record(`admin no page errors ${label}`, admin.errors.length === 0, {
      errors: admin.errors.slice(0, 5),
    });
  } catch (e) {
    record(`admin run ${label}`, false, { error: String(e?.message ?? e).slice(0, 300) });
  } finally {
    await admin.ctx.close();
  }
}

await browser.close();
await db.end();
console.log(`browser-check-interactions: ${log.length - failures}/${log.length} passed against ${base}`);
process.exit(failures ? 1 : 0);
