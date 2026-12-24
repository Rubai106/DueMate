// v0.25.0 — honest setup and integration status, for Settings and
// `npm run doctor`. A state is only "active" when there is recorded
// evidence that the integration worked; otherwise "configured, untested".
// Values are never returned — only whether each one is set.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { validateEnvironment } from "./env-check.ts";
import { dhakaDateOf } from "./dates.ts";
import { groqFailureMessage, type GroqErrorKind } from "./groq.ts";

export type IntegrationState = "ok" | "not_configured" | "configured_untested" | "sandbox" | "active" | "disabled" | "error" | "auth_failed";
export interface IntegrationStatus {
  key: string;
  name: string;
  required: boolean;
  state: IntegrationState;
  detail: string;
  /** What to do next, if anything. */
  fix?: string;
}

export interface AiStatus extends IntegrationStatus {
  /** May staff use AI-backed features right now? Only after a request
   *  actually succeeded (active) or before any test (configured,
   *  untested — the first real request decides). Never when the last
   *  request failed or no key is set. */
  usable: boolean;
  lastOk: string | null;
  lastFail: string | null;
  failKind: string | null;
}

/** v0.26.0 — AI assistance status from the recorded outcomes only.
 *  Used by Settings (integrations table) and Practice (status strip). */
export async function aiAssistanceStatus(query: Query | null, env: NodeJS.ProcessEnv = process.env, tenant: number | null = null): Promise<AiStatus> {
  const keySet = set(env, "GROQ_API_KEY");
  let ok: string | null = null, fail: string | null = null, failKind: string | null = null;
  if (query && keySet) {
    try {
      // Only FINALIZED rows are outcomes (a 'reserved' row is written
      // before the provider is called). Latest outcome wins, by when it
      // landed, so a successful retry clears an earlier failure.
      const r = (await query(`SELECT max(coalesce(finalized_at, created_at)) FILTER (WHERE success) AS ok,
                                     max(coalesce(finalized_at, created_at)) FILTER (WHERE NOT success) AS fail,
                                     (SELECT error_kind FROM provider_usage_events f WHERE f.provider='groq' AND f.status='finalized' AND NOT f.success AND f.feature <> 'khata_photo'
                                        AND ($1::int IS NULL OR f.distributor_id=$1)
                                      ORDER BY coalesce(f.finalized_at, f.created_at) DESC LIMIT 1) AS kind
        FROM provider_usage_events WHERE provider='groq' AND status='finalized' AND feature <> 'khata_photo'
          AND coalesce(finalized_at, created_at) > now() - interval '30 days'
          AND ($1::int IS NULL OR distributor_id=$1)`, [tenant])).rows[0];
      ok = r?.ok ? new Date(String(r.ok)).toISOString() : null;
      fail = r?.fail ? new Date(String(r.fail)).toISOString() : null;
      failKind = r?.kind ? String(r.kind) : null;
    } catch { /* table or column missing on very old schemas */ }
  }
  const failedLast = !!fail && (!ok || fail > ok);
  const base = { key: "ai", name: "AI assistance (Groq) — optional", required: false, lastOk: ok, lastFail: fail, failKind: failedLast ? failKind : null };
  if (!keySet) return { ...base, state: "not_configured", usable: false,
    detail: "Off. Everything works without it; only Practice and speech-to-text need it.",
    fix: "Optional: set GROQ_API_KEY (free key at console.groq.com). Text, audio and khata photos go to Groq only when staff use Practice, speech input or “Read with AI”." };
  if (failedLast && failKind === "auth") return { ...base, state: "auth_failed", usable: false,
    detail: `Groq authentication failed on ${dhakaDateOf(fail)}.`, fix: groqFailureMessage("auth") };
  if (failedLast) return { ...base, state: "error", usable: false,
    detail: `The last request failed on ${dhakaDateOf(fail)}. ${groqFailureMessage((failKind as GroqErrorKind) ?? null)} Use “Retry test” — a successful test clears this.` };
  if (ok) return { ...base, state: "active", usable: true, detail: `Working — last successful request ${dhakaDateOf(ok)}.` };
  return { ...base, state: "configured_untested", usable: true,
    detail: "Key is set but not tested in the last 30 days.", fix: "Use “Test connection” to check it." };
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
  let noTables = false;
  if (query) {
    try {
      await query("SELECT 1");
      dbOk = true;
      const files = readdirSync(join(process.cwd(), "migrations")).filter((f) => /^\d+_.*\.js$/.test(f)).map((f) => f.replace(/\.js$/, ""));
      const applied = new Set((await query("SELECT name FROM pgmigrations")).rows.map((r) => String(r.name)));
      pending = files.filter((f) => !applied.has(f)).length;
    } catch (e) { noTables = (e as { code?: string })?.code === "42P01"; }
  }
  // v0.28.0 (OPS-5): connected but the migration list is unreadable is not
  // "all applied" — an empty database reported itself ready.
  const unknown = dbOk && pending === null;
  out.push({ key: "database", name: "Database (PostgreSQL)", required: true,
    state: !set(env, "DATABASE_URL") ? "not_configured" : !dbOk || unknown || pending ? "error" : "ok",
    detail: !set(env, "DATABASE_URL") ? "DATABASE_URL is not set." : !dbOk ? "Cannot connect to the database." : noTables ? "Connected, but there are no DueMate tables yet." : unknown ? "Connected, but could not check migrations." : pending ? `${pending} migration(s) not applied.` : "Connected; all migrations applied.",
    fix: !set(env, "DATABASE_URL") ? "Set DATABASE_URL to a postgres:// connection string." : !dbOk ? "Check DATABASE_URL, the network and the database password." : unknown && !noTables ? "Check that the database user can read pgmigrations and that the migrations folder is deployed." : noTables || pending ? "Run: npm run migrate" : undefined });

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

  // Optional: AI assistance (Groq) — ONE derivation (aiAssistanceStatus)
  // shared with Practice, so the two pages can never disagree.
  out.push(await aiAssistanceStatus(query && dbOk ? query : null, env, tenant));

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
      : bk > 0 && bk < 4 ? "Half-configured — some bKash values are missing." : sandbox ? (bk === 0 ? "Sandbox — bKash public test credentials, test payments only." : "Sandbox — test payments only.")
      : bkLive ? "Live — verified bKash payments recorded." : "Live credentials set; no verified live payment yet.",
    fix: bk > 0 && bk < 4 ? "Set all of BKASH_USERNAME, BKASH_PASSWORD, BKASH_APP_KEY, BKASH_APP_SECRET, or none." : !sandbox && bk === 4 && !bkLive ? "Test one small live payment end to end before relying on it." : undefined });

  // Phone calls: DueMate places none.
  out.push({ key: "telephony", name: "Phone calls", required: false, state: truthy(env.DUEMATE_ALLOW_REAL_DISPATCH) ? "error" : "disabled",
    detail: truthy(env.DUEMATE_ALLOW_REAL_DISPATCH)
      ? "DUEMATE_ALLOW_REAL_DISPATCH is on. Automated calling is not part of the supported product."
      : "DueMate places no calls. “Call retailer” opens the staff member's own phone dialler."
        + (env.AI_CALL_STATION_SECRET ? " AI calls ring a registered test phone, never a retailer." : ""),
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
  ok: "OK", not_configured: "Not connected", configured_untested: "Connected, not tested", sandbox: "Test mode",
  active: "Active", disabled: "Disabled", error: "Needs attention", auth_failed: "Authentication failed",
};
