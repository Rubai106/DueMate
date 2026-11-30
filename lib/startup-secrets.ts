// Production secrets, fail-closed (v0.11.2, review P1 item 1d).
//
// RETAILER_LINK_SECRET signs the one-time retailer links and
// RECEIPT_HMAC_SECRET keys the PromiseProof receipt fingerprints.
// Both are REQUIRED in production: a deployment without them would
// silently mint links / receipts that die on restart (the random
// per-process fallback in lib/retailer-links.ts and lib/receipts.ts).
// The check lives here — a pure function over an env record — so it
// is unit-testable without booting the server, and
// instrumentation.ts calls it at the earliest server boot path.
//
// In non-production the check is a no-op: local dev and the test
// suite (NODE_ENV=test or unset) keep the loud warning + random
// in-memory fallback. Only NODE_ENV === "production" fails closed.

/** The secrets a production boot must have. */
export const REQUIRED_PRODUCTION_SECRETS = ["RETAILER_LINK_SECRET", "RECEIPT_HMAC_SECRET"] as const;

/** Which required secrets are missing (unset or empty) — but only
 *  under NODE_ENV === "production". Any other NODE_ENV returns []
 *  so local dev and tests keep working with unset secrets. */
export function missingProductionSecrets(env: NodeJS.ProcessEnv = process.env): string[] {
  if (env.NODE_ENV !== "production") return [];
  return REQUIRED_PRODUCTION_SECRETS.filter((key) => !env[key]?.trim());
}

/** Throw (refusing to boot) when a required production secret is
 *  missing. The message names exactly which secrets are missing so
 *  the deploy log says what to set. */
export function assertProductionSecrets(env: NodeJS.ProcessEnv = process.env): void {
  const missing = missingProductionSecrets(env);
  if (missing.length > 0) {
    throw new Error(
      `[DueMate] FATAL: refusing to boot in production — missing required secret(s): ${missing.join(", ")}. ` +
        "Set them in the environment (see DEPLOY.md)."
    );
  }
}
