// v0.22.0 — environment validation at startup. Errors refuse a production
// boot with a message naming each variable and what is wrong; warnings are
// logged. Values are never printed (only names), so the log carries no
// secret. Non-production boots only warn, so local dev and tests work.
import { testContactMinutes } from "./contact-window.ts";

export interface EnvReport { errors: string[]; warnings: string[] }

const truthy = (v: string | undefined) => /^(1|true|yes|on)$/i.test((v ?? "").trim());

export function validateEnvironment(env: NodeJS.ProcessEnv = process.env): EnvReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const prod = env.NODE_ENV === "production";
  const need = prod ? errors : warnings;

  const dbUrl = (env.DATABASE_URL ?? "").trim();
  if (!dbUrl) errors.push("DATABASE_URL is not set — DueMate needs a PostgreSQL connection string (postgres://user:pass@host:5432/db).");
  else {
    try {
      const u = new URL(dbUrl);
      if (!/^postgres(ql)?:$/.test(u.protocol)) errors.push("DATABASE_URL must start with postgres:// or postgresql://.");
      if (prod && /^(localhost|127\.0\.0\.1)$/.test(u.hostname) === false && !/sslmode=(require|verify-full|verify-ca)/.test(u.search) && !/\bneon\.tech$/.test(u.hostname))
        warnings.push("DATABASE_URL has no sslmode=require — use TLS to a remote database.");
    } catch {
      errors.push("DATABASE_URL is not a valid URL.");
    }
  }

  for (const key of ["RETAILER_LINK_SECRET", "RECEIPT_HMAC_SECRET"]) {
    const v = (env[key] ?? "").trim();
    if (!v) need.push(`${key} is not set — generate one with: openssl rand -hex 32`);
    else if (v.length < 32) need.push(`${key} is shorter than 32 characters — generate one with: openssl rand -hex 32`);
  }
  if (env.RETAILER_LINK_SECRET && env.RETAILER_LINK_SECRET === env.RECEIPT_HMAC_SECRET)
    need.push("RETAILER_LINK_SECRET and RECEIPT_HMAC_SECRET must be different values.");

  // Demo flags are allowed only against a disposable database whose name
  // ends in "_demo" (the same rule scripts/reset-demo.mjs enforces); on
  // any other database they would mix demo data and logins into real books.
  let demoDb = false;
  try { demoDb = /_demo$/.test(new URL(dbUrl).pathname); } catch { /* reported above */ }
  for (const [key, what] of [["DUEMATE_DEMO_DATASET", "sample data"], ["DUEMATE_SEED_DEMO_STAFF", "sample logins"]] as const) {
    if (!prod || !truthy(env[key])) continue;
    if (demoDb) warnings.push(`${key}=true — this is a disposable sample deployment (${what}); never point it at real books.`);
    else errors.push(`${key}=true puts ${what} into a database whose name does not end in "_demo" — unset it for a real deployment.`);
  }
  if (truthy(env.DUEMATE_ALLOW_REAL_DISPATCH)) warnings.push("DUEMATE_ALLOW_REAL_DISPATCH is on — real phone dispatch is enabled. Leave it off unless the operator approved live calling.");

  const hops = env.DUEMATE_TRUSTED_PROXY_HOPS;
  if (hops !== undefined && hops !== "" && !/^\d+$/.test(hops)) errors.push("DUEMATE_TRUSTED_PROXY_HOPS must be a whole number (0 when nothing sits in front of the app, 1 behind one proxy).");
  if (prod && (hops === undefined || hops === "")) warnings.push("DUEMATE_TRUSTED_PROXY_HOPS is unset — login rate limiting may key on the proxy's address. Set it to the number of proxies in front of the app.");

  const appUrl = (env.NEXT_PUBLIC_APP_URL ?? "").trim();
  if (prod && !appUrl) warnings.push("NEXT_PUBLIC_APP_URL is unset — set it to the public https:// address.");
  else if (prod && appUrl && !appUrl.startsWith("https://")) errors.push("NEXT_PUBLIC_APP_URL must be an https:// address in production.");

  const bkash = ["BKASH_USERNAME", "BKASH_PASSWORD", "BKASH_APP_KEY", "BKASH_APP_SECRET"];
  const setB = bkash.filter((k) => (env[k] ?? "").trim());
  if (setB.length > 0 && setB.length < bkash.length)
    errors.push(`bKash is half-configured: set all of ${bkash.join(", ")} or none (missing: ${bkash.filter((k) => !setB.includes(k)).join(", ")}).`);
  if (setB.length === bkash.length && !truthy(env.BKASH_SANDBOX ?? "true"))
    warnings.push("BKASH_SANDBOX is false — live bKash. Confirm the merchant account and callback URL before accepting payments.");

  const pool = env.DUEMATE_PG_POOL_MAX;
  if (pool && !/^\d+$/.test(pool)) errors.push("DUEMATE_PG_POOL_MAX must be a whole number.");

  for (const k of ["CALL_HOURS_START", "CALL_HOURS_END"]) {
    const v = env[k];
    if (v && !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) errors.push(`${k} must be HH:MM (24-hour).`);
  }
  if (env.DUEMATE_TEST_CONTACT_TIME) {
    if (testContactMinutes(env) === null) errors.push("DUEMATE_TEST_CONTACT_TIME is a test-only clock (HH:MM) and works only with DUEMATE_DEMO_DATASET=true and a local database whose name ends in _demo — unset it.");
    else warnings.push("DUEMATE_TEST_CONTACT_TIME is set — contact hours use a fixed test time, not the real clock.");
  }
  return { errors, warnings };
}

/** Called once at boot. Production with errors → throws (the caller exits). */
export function assertEnvironment(env: NodeJS.ProcessEnv = process.env, log: (m: string) => void = console.warn): void {
  const { errors, warnings } = validateEnvironment(env);
  for (const w of warnings) log(`[DueMate] config warning: ${w}`);
  if (errors.length === 0) return;
  const msg = `[DueMate] configuration error(s):\n  - ${errors.join("\n  - ")}\nSee .env.example and docs/CONFIGURATION.md, or run: npm run doctor`;
  if (env.NODE_ENV === "production") throw new Error(`${msg}\nRefusing to start.`);
  log(msg);
}
