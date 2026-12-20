// v0.25.0 — honest setup and integration status, for Settings and
// `npm run doctor`. A state is only "active" when there is recorded
// evidence that the integration worked; otherwise "configured, untested".
// Values are never returned — only whether each one is set.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { validateEnvironment } from "./env-check.ts";

export type IntegrationState = "ok" | "not_configured" | "configured_untested" | "sandbox" | "active" | "disabled" | "error";
export interface IntegrationStatus {
  key: string;
  name: string;
  required: boolean;
  state: IntegrationState;
  detail: string;
  /** What to do next, if anything. */
  fix?: string;
}

type Query = (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
const set = (env: NodeJS.ProcessEnv, k: string) => !!(env[k] ?? "").trim();
const truthy = (v: string | undefined) => /^(1|true|yes|on)$/i.test((v ?? "").trim());

export async function integrationStatus(query: Query | null, env: NodeJS.ProcessEnv = process.env, tenant: number | null = null): Promise<IntegrationStatus[]> {
  const out: IntegrationStatus[] = [];
  const { errors, warnings } = validateEnvironment(env);
  const mention = (k: string) => [...errors, ...warnings].find((m) => m.startsWith(k));

  // Database + migrations.
  let dbOk = false;
  let pending: number | null = null;
  if (query) {
    try {
      await query("SELECT 1");
      dbOk = true;
      const files = readdirSync(join(process.cwd(), "migrations")).filter((f) => /^\d+_.*\.js$/.test(f)).map((f) => f.replace(/\.js$/, ""));
      const applied = new Set((await query("SELECT name FROM pgmigrations")).rows.map((r) => String(r.name)));
      pending = files.filter((f) => !applied.has(f)).length;
    } catch { /* reported below */ }
  }
  out.push({ key: "database", name: "Database (PostgreSQL)", required: true,
    state: !set(env, "DATABASE_URL") ? "not_configured" : !dbOk ? "error" : pending ? "error" : "ok",
    detail: !set(env, "DATABASE_URL") ? "DATABASE_URL is not set." : !dbOk ? "Cannot connect to the database." : pending ? `${pending} migration(s) not applied.` : "Connected; all migrations applied.",
    fix: !set(env, "DATABASE_URL") ? "Set DATABASE_URL to a postgres:// connection string." : !dbOk ? "Check DATABASE_URL, the network and the database password." : pending ? "Run: npm run migrate" : undefined });

  for (const [k, name, what] of [["RETAILER_LINK_SECRET", "Retailer link signing key", "retailer bill links"], ["RECEIPT_HMAC_SECRET", "Receipt signing key", "payment and commitment receipts"]] as const) {
    const problem = mention(k);
    out.push({ key: k, name, required: true, state: !set(env, k) ? "not_configured" : problem ? "error" : "ok",
      detail: !set(env, k) ? `Not set — ${what} stop working when the server restarts.` : problem ?? "Set.",
      fix: !set(env, k) || problem ? `Set ${k} to the output of: openssl rand -hex 32` : undefined });
  }
  const appUrl = (env.NEXT_PUBLIC_APP_URL ?? "").trim();
  out.push({ key: "NEXT_PUBLIC_APP_URL", name: "Public address", required: env.NODE_ENV === "production",
    state: !appUrl ? "not_configured" : mention("NEXT_PUBLIC_APP_URL") ? "error" : "ok",
    detail: !appUrl ? "Not set — links in messages use the address of the current request." : mention("NEXT_PUBLIC_APP_URL") ?? appUrl.replace(/^(https?:\/\/[^/]+).*$/, "$1"),
    fix: !appUrl && env.NODE_ENV === "production" ? "Set NEXT_PUBLIC_APP_URL to your https:// address." : undefined });

  // Optional: AI assistance (Groq).
  let aiLast: { ok: string | null; fail: string | null } = { ok: null, fail: null };
  if (query && dbOk && set(env, "GROQ_API_KEY")) {
    try {
      // Only FINALIZED rows are outcomes. A 'reserved' row is
      // inserted with success=false BEFORE the provider is called
      // (and a 'released' row's call provably never happened) —
      // counting either as a failure flipped this row to "Needs
      // attention" for a request still in flight, released, or
      // whose finalize write failed after Groq actually answered.
      // Order by when the outcome landed (finalized_at), not when
      // the reservation was made, so a retry that finishes after an
      // earlier failure clears the state.
      const r = (await query(`SELECT max(coalesce(finalized_at, created_at)) FILTER (WHERE success) AS ok,
                                     max(coalesce(finalized_at, created_at)) FILTER (WHERE NOT success) AS fail
        FROM provider_usage_events WHERE provider='groq' AND status='finalized'
          AND coalesce(finalized_at, created_at) > now() - interval '30 days'
          AND ($1::int IS NULL OR distributor_id=$1)`, [tenant])).rows[0];
      // Full timestamps, not dates: a same-day retry that succeeds
      // after a failure (or fails after a success) must flip the
      // state — date-only comparison called both "active".
      aiLast = { ok: r?.ok ? new Date(String(r.ok)).toISOString() : null, fail: r?.fail ? new Date(String(r.fail)).toISOString() : null };
    } catch { /* table missing on very old schemas */ }
  }
  out.push({ key: "ai", name: "AI assistance (Groq) — optional", required: false,
    state: !set(env, "GROQ_API_KEY") ? "not_configured" : aiLast.fail && (!aiLast.ok || aiLast.fail > aiLast.ok) ? "error" : aiLast.ok ? "active" : "configured_untested",
    detail: !set(env, "GROQ_API_KEY") ? "Off. Everything works without it; the practice conversation and speech-to-text need it."
      : aiLast.fail && (!aiLast.ok || aiLast.fail > aiLast.ok) ? `The last request failed (${aiLast.fail.slice(0, 10)}). Use “Retry test” to check the key again — a successful test clears this.` : aiLast.ok ? `Last successful request ${aiLast.ok.slice(0, 10)}.` : "Key is set; no request has been made in the last 30 days. Use “Test connection” to verify it.",
    fix: !set(env, "GROQ_API_KEY") ? "Optional: set GROQ_API_KEY (free key at console.groq.com). Text and audio are sent to Groq only when staff use the practice conversation or speech input." : undefined });

  // Optional: bKash.
  const bk = ["BKASH_USERNAME", "BKASH_PASSWORD", "BKASH_APP_KEY", "BKASH_APP_SECRET"].filter((k) => set(env, k)).length;
  const sandbox = truthy(env.BKASH_SANDBOX ?? "true");
  let bkLive = false;
  if (query && dbOk && bk === 4 && !sandbox) {
    try { bkLive = Number((await query("SELECT count(*)::int AS n FROM payments WHERE source='BKASH' AND matched AND environment='operational'")).rows[0]?.n ?? 0) > 0; } catch { /* ignore */ }
  }
  out.push({ key: "bkash", name: "bKash payments — optional", required: false,
    state: bk === 0 && !sandbox ? "not_configured" : bk > 0 && bk < 4 ? "error" : sandbox ? "sandbox" : bkLive ? "active" : "configured_untested",
    detail: bk === 0 && !sandbox ? "Off. Retailers pay cash or bKash directly; staff record it and the owner verifies it."
      : bk > 0 && bk < 4 ? "Half-configured — some bKash values are missing." : sandbox ? (bk === 0 ? "Sandbox — bKash public test credentials, test payments only, no real money moves." : "Sandbox — test payments only, no real money moves.")
      : bkLive ? "Live — verified bKash payments recorded." : "Live credentials set; no verified live payment yet.",
    fix: bk > 0 && bk < 4 ? "Set all of BKASH_USERNAME, BKASH_PASSWORD, BKASH_APP_KEY, BKASH_APP_SECRET, or none." : !sandbox && bk === 4 && !bkLive ? "Test one small live payment end to end before relying on it." : undefined });

  // Phone calls: DueMate places none.
  out.push({ key: "telephony", name: "Phone calls", required: false, state: truthy(env.DUEMATE_ALLOW_REAL_DISPATCH) ? "error" : "disabled",
    detail: truthy(env.DUEMATE_ALLOW_REAL_DISPATCH)
      ? "DUEMATE_ALLOW_REAL_DISPATCH is on. Automated calling is not part of the supported product."
      : "DueMate places no calls. “Call retailer” opens the staff member's own phone dialler.",
    fix: truthy(env.DUEMATE_ALLOW_REAL_DISPATCH) ? "Unset DUEMATE_ALLOW_REAL_DISPATCH." : undefined });

  // Partner API keys (this workspace).
  if (query && dbOk && tenant !== null) {
    try {
      const n = Number((await query("SELECT count(*)::int AS n FROM partner_keys WHERE distributor_id=$1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())", [tenant])).rows[0]?.n ?? 0);
      out.push({ key: "partner", name: "Partner API — optional", required: false, state: n ? "active" : "not_configured",
        detail: n ? `${n} active read-only key(s).` : "No keys. Only needed to share invoices with another system." });
    } catch { /* ignore */ }
  }
  return out;
}

export const STATE_LABEL: Record<IntegrationState, string> = {
  ok: "OK", not_configured: "Not configured", configured_untested: "Configured, untested", sandbox: "Sandbox",
  active: "Active", disabled: "Disabled", error: "Needs attention",
};
