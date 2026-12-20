// Demo-day preflight (v0.15.0, Batch 4, audit J-P1-05): one command,
// one checklist. GET /api/health reports per-provider booleans, but
// nothing checked the *demo* state — demo accounts present, seed
// loaded, tick secret set, auto-call as intended, Groq reachable,
// live site awake, sample asset honest. This module is the check
// itself: a script (scripts/preflight.mjs) and an admin-only route
// (GET /api/admin/preflight) both run it, so the same list is what
// the operator runs before every demo and before the video shoot.
//
// Every check reports PASS / FAIL / WARN / SKIP with the exact fix
// for a FAIL. `ok` is true only when nothing FAILs — a WARN is a
// human decision (auto-call ON, no live provider), a SKIP is a check
// that cannot run here (no live URL configured). Nothing is faked:
// a deploy-dependent check that cannot run reports SKIP, never PASS.
// No check ever prints a secret, key or token — booleans and counts
// only, like /api/health.
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  getPool,
  getUserByUsername,
  isDemoSeedData,
  listInvoices,
  listShops,
  getAutoCallSettings,
} from "./db.ts";
import { twilioConfigured } from "./twilio.ts";

export type PreflightStatus = "pass" | "fail" | "warn" | "skip";

export interface PreflightCheck {
  id: string;
  label: string;
  status: PreflightStatus;
  detail: string;
  fix?: string;
}

export interface PreflightResult {
  ok: boolean;
  checks: PreflightCheck[];
  checkedAt: string;
}

export interface PreflightOptions {
  /** Live site URL to probe. Defaults to NEXT_PUBLIC_APP_URL. */
  publicUrl?: string;
  /** Repo root for the sample-khata source check. Defaults to the
   *  directory above lib/. Tests point it at a temp dir. */
  repoRoot?: string;
  /** Network probe override (tests inject a stub so no real request
   *  is made). Receives a URL, returns { reachable, ok }. */
  probe?: (url: string) => Promise<{ reachable: boolean; ok: boolean }>;
}

const PROBE_TIMEOUT_MS = 3000;

async function defaultProbe(url: string): Promise<{ reachable: boolean; ok: boolean }> {
  try {
    const res = await fetch(url, {
      method: "GET",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      redirect: "manual",
    });
    return { reachable: true, ok: res.ok };
  } catch {
    return { reachable: false, ok: false };
  }
}

type Counts = { shops: number; invoices: number; promises: number; receipts: number; disputes: number };

async function counts(): Promise<Counts> {
  const pool = getPool();
  const one = async (sql: string) => Number((await pool.query(sql)).rows[0].c);
  return {
    shops: await one("SELECT COUNT(*) c FROM shops"),
    invoices: await one("SELECT COUNT(*) c FROM invoices"),
    promises: await one("SELECT COUNT(*) c FROM promises"),
    receipts: await one("SELECT COUNT(*) c FROM receipts"),
    disputes: await one("SELECT COUNT(*) c FROM disputes"),
  };
}

/** The demo seed fixture, exactly as the seed creates it: 5 shops /
 *  5 invoices / 2 promises / 1 receipt / 1 dispute across the whole
 *  database (distributor 1 sees 4 shops / 4 invoices). */
const SEED_COUNTS = { shops: 5, invoices: 6, promises: 2, receipts: 1, disputes: 1 };

function countsDetail(c: Counts): string {
  return `${c.shops} shops / ${c.invoices} invoices / ${c.promises} promises / ${c.receipts} receipt(s) / ${c.disputes} dispute(s)`;
}

export async function runPreflight(opts: PreflightOptions = {}): Promise<PreflightResult> {
  const probe = opts.probe ?? defaultProbe;
  const repoRoot =
    opts.repoRoot ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const checks: PreflightCheck[] = [];

  // 1. Groq — the AI call cannot run without it.
  const groqConfigured = Boolean((process.env.GROQ_API_KEY ?? "").trim());
  if (!groqConfigured) {
    checks.push({
      id: "groq",
      label: "Groq configured and reachable",
      status: "fail",
      detail: "GROQ_API_KEY is not set — the AI call cannot run.",
      fix: "Set GROQ_API_KEY in the environment (or connect Groq through the secure vault) and restart.",
    });
  } else {
    const r = await probe("https://api.groq.com/openai/v1/models");
    checks.push(
      r.reachable
        ? {
            id: "groq",
            label: "Groq configured and reachable",
            status: "pass",
            detail: "GROQ_API_KEY is set and api.groq.com answers.",
          }
        : {
            id: "groq",
            label: "Groq configured and reachable",
            status: "fail",
            detail: "GROQ_API_KEY is set but api.groq.com is not answering.",
            fix: "Check the network and the key, then run the preflight again.",
          },
    );
  }

  // 2. Twilio — a real phone call needs it; the browser demo does not.
  const twilioIsConfigured = twilioConfigured();
  if (!twilioIsConfigured) {
    checks.push({
      id: "twilio",
      label: "Twilio provider",
      status: "warn",
      detail: "Twilio is not configured — no live phone calls; the browser practice call still works.",
      fix: "Configure Twilio (DEPLOY.md) for real phone calls, or practise with the browser call.",
    });
  } else {
    const r = await probe("https://api.twilio.com/");
    checks.push(
      r.reachable
        ? {
            id: "twilio",
            label: "Twilio provider",
            status: "pass",
            detail: "Twilio is configured and api.twilio.com answers.",
          }
        : {
            id: "twilio",
            label: "Twilio provider",
            status: "fail",
            detail: "Twilio is configured but api.twilio.com is not answering.",
            fix: "Check the network and the Twilio credentials, then run the preflight again.",
          },
    );
  }

  // 3. Demo accounts — both published demo logins present and active.
  const flagOn =
    String(process.env.DUEMATE_SEED_DEMO_STAFF ?? "").trim().toLowerCase() === "true";
  const d1 = await getUserByUsername("demo-staff-d1");
  const d2 = await getUserByUsername("demo-staff-d2");
  if (!flagOn) {
    checks.push({
      id: "demo-accounts",
      label: "Sample accounts present and active",
      status: "fail",
      detail: "DUEMATE_SEED_DEMO_STAFF is not true — the startup migration disables the sample logins.",
      fix: "Set DUEMATE_SEED_DEMO_STAFF=true in the environment before the next deploy/restart, then re-seed with scripts/reset-demo.mjs.",
    });
  } else if (!d1 || d1.active !== 1) {
    checks.push({
      id: "demo-accounts",
      label: "Sample accounts present and active",
      status: "fail",
      detail: "The sample staff account is missing or inactive — the sample entry cannot appear.",
      fix: "Re-seed with scripts/reset-demo.mjs (DUEMATE_SEED_DEMO_STAFF=true).",
    });
  } else if (!d2 || d2.active !== 1) {
    checks.push({
      id: "demo-accounts",
      label: "Sample accounts present and active",
      status: "warn",
      detail: "The first sample staff account is active; the second is missing or inactive.",
      fix: "Re-seed with scripts/reset-demo.mjs to restore both sample logins.",
    });
  } else {
    checks.push({
      id: "demo-accounts",
      label: "Sample accounts present and active",
      status: "pass",
      detail: "Both sample staff accounts are present and active.",
    });
  }

  // 4. Seed counts — the database is exactly the demo seed.
  const c = await counts();
  const seedOk = (await isDemoSeedData(1)) && (await listShops(1)).length === 4 && (await listInvoices(1)).length === 4;
  const countsExact =
    c.shops === SEED_COUNTS.shops &&
    c.invoices === SEED_COUNTS.invoices &&
    c.promises === SEED_COUNTS.promises &&
    c.receipts === SEED_COUNTS.receipts &&
    c.disputes === SEED_COUNTS.disputes;
  checks.push(
    seedOk && countsExact
      ? {
          id: "seed-counts",
          label: "Seed loaded (exact sample fixture)",
          status: "pass",
          detail: `Database is exactly the sample seed: ${countsDetail(c)}.`,
        }
      : {
          id: "seed-counts",
          label: "Seed loaded (exact sample fixture)",
          status: "fail",
          detail: `Database is not the sample seed: ${countsDetail(c)} (expected 5 shops / 6 invoices / 2 promises / 1 receipt / 1 dispute).`,
          fix: "Run scripts/reset-demo.mjs (DUEMATE_SEED_DEMO_STAFF=true) to restore the seeded sample database.",
        },
  );

  // 5. Tick secret — the external ping cannot authenticate without it.
  const tickSecret = (process.env.AUTO_CALL_TICK_SECRET ?? "").trim();
  checks.push(
    tickSecret
      ? {
          id: "tick-secret",
          label: "Auto-call tick secret set",
          status: "pass",
          detail: "AUTO_CALL_TICK_SECRET is set — the external ping can authenticate.",
        }
      : {
          id: "tick-secret",
          label: "Auto-call tick secret set",
          status: "fail",
          detail: "AUTO_CALL_TICK_SECRET is not set — the external ping cannot authenticate.",
          fix: "Set AUTO_CALL_TICK_SECRET by hand in the Render dashboard (it is not in render.yaml by design).",
        },
  );

  // 6. Auto-call setting — OFF is the safe demo state.
  const settings = await getAutoCallSettings(1);
  checks.push(
    settings.enabled
      ? {
          id: "auto-call",
          label: "Auto-call setting",
          status: "warn",
          detail: `Auto-call is ON for distributor 1 (${settings.windowStart}–${settings.windowEnd} Dhaka, max ${settings.maxPerDay}/day) — the next tick will dial.`,
          fix: "Turn auto-call off on the dashboard for a staged walkthrough, unless live dialling is intended.",
        }
      : {
          id: "auto-call",
          label: "Auto-call setting",
          status: "pass",
          detail: `Auto-call is OFF for distributor 1 (${settings.windowStart}–${settings.windowEnd} Dhaka window stored) — no accidental calls on stage.`,
        },
  );

  // 7. Sample khata — the button was removed in Batch 2 (asset
  // missing); the preflight expects that honest state, not the
  // button. A code reference to a missing file is a 404 on stage.
  const panelPath = path.join(repoRoot, "app", "ImportPanel.tsx");
  const assetPath = path.join(repoRoot, "public", "sample-khata.png");
  let panelSrc = "";
  try {
    panelSrc = readFileSync(panelPath, "utf8");
  } catch {
    panelSrc = "";
  }
  const referencesAsset = panelSrc.includes("sample-khata.png");
  const assetExists = existsSync(assetPath);
  checks.push(
    !referencesAsset && !assetExists
      ? {
          id: "sample-khata",
          label: "Sample khata path is honest",
          status: "pass",
          detail: "The sample-khata button was removed (asset missing) — import runs via photo/upload.",
        }
      : !referencesAsset && assetExists
        ? {
            id: "sample-khata",
            label: "Sample khata path is honest",
            status: "pass",
            detail: "A sample khata image is present and no dead button references it.",
          }
        : referencesAsset && assetExists
          ? {
              id: "sample-khata",
              label: "Sample khata path is honest",
              status: "pass",
              detail: "The sample-khata button has its image — the first-step sample path works.",
            }
          : {
              id: "sample-khata",
              label: "Sample khata path is honest",
              status: "fail",
              detail: "app/ImportPanel.tsx references /sample-khata.png but the file does not exist — the button 404s.",
              fix: "Remove the button, or supply a real photograph of a ledger (never a generated table) at public/sample-khata.png.",
            },
  );

  // 8. Live site — deploy-dependent; SKIP honestly when no URL is
  // configured instead of pretending the deploy is awake.
  const publicUrl = (opts.publicUrl ?? process.env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/$/, "");
  if (!publicUrl) {
    checks.push({
      id: "live-url",
      label: "Live site awake",
      status: "skip",
      detail: "No live URL configured — the deploy cannot be checked from here.",
      fix: "Set NEXT_PUBLIC_APP_URL after the first deploy, and check the Render dashboard (the service was suspended, 503).",
    });
  } else {
    const r = await probe(`${publicUrl}/api/health`);
    checks.push(
      r.ok
        ? {
            id: "live-url",
            label: "Live site awake",
            status: "pass",
            detail: `${publicUrl}/api/health answers.`,
          }
        : {
            id: "live-url",
            label: "Live site awake",
            status: "fail",
            detail: `${publicUrl}/api/health is not answering.`,
            fix: "Check the Render dashboard — a 503 means the service is suspended.",
          },
    );
  }

  // 9. Boot secrets — the server refuses to boot without them.
  const linkSecret = Boolean((process.env.RETAILER_LINK_SECRET ?? "").trim());
  const hmacSecret = Boolean((process.env.RECEIPT_HMAC_SECRET ?? "").trim());
  checks.push(
    linkSecret && hmacSecret
      ? {
          id: "secrets",
          label: "Boot secrets set",
          status: "pass",
          detail: "RETAILER_LINK_SECRET and RECEIPT_HMAC_SECRET are both set.",
        }
      : {
          id: "secrets",
          label: "Boot secrets set",
          status: "fail",
          detail: `Missing: ${[!linkSecret && "RETAILER_LINK_SECRET", !hmacSecret && "RECEIPT_HMAC_SECRET"].filter(Boolean).join(", ")}.`,
          fix: "Set both secrets in the environment — the server refuses to boot without them.",
        },
  );

  return {
    ok: checks.every((c) => c.status !== "fail"),
    checks,
    checkedAt: new Date().toISOString(),
  };
}
