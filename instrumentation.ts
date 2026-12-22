// Runs once when the Next.js server starts (Node runtime only).
// The startup jobs: fail closed in production when a required secret
// (RETAILER_LINK_SECRET, RECEIPT_HMAC_SECRET) is missing (v0.11.2,
// review P1 item 1d) — a production deployment without them refuses
// to boot instead of silently minting links / receipts that die on
// restart; then warn loudly when either secret is unset in
// non-production (v0.11.0, Phase 1 item 1b / Phase 3 item 3a) — in
// that case the dev fallback secret is random per process.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { assertProductionSecrets } = await import("./lib/startup-secrets.ts");
    try {
      assertProductionSecrets();
      // v0.22.0 — full environment validation (names only, never values).
      const { assertEnvironment } = await import("./lib/env-check.ts");
      assertEnvironment();
    } catch (e) {
      // Throwing inside register() surfaces as an unhandled rejection
      // and Next keeps the process alive without listening — a deploy
      // would hang instead of failing. Exit outright: refusing to boot
      // means the process must not stay up.
      console.error(e instanceof Error ? e.message : e);
      process.exit(1);
    }
    const { warnRetailerLinkSecretFallback } = await import("./lib/retailer-links.ts");
    warnRetailerLinkSecretFallback();
    const { warnReceiptHmacSecretFallback } = await import("./lib/receipts.ts");
    warnReceiptHmacSecretFallback();
    // Call-data retention (v0.12.2, ~73 plan Batch 1, audit E §14
    // F8): scrub transcripts older than the retention period and
    // delete old TTS audio, once at server start. Never during a
    // build (NEXT_PHASE) — the build must not touch the database —
    // and never blocking boot: a failure is logged and the server
    // carries on, and the admin can re-run it on demand from
    // POST /api/admin/retention/run.
    if (process.env.NEXT_PHASE !== "phase-production-build") {
      // Postgres migrations (v0.18.0): apply any pending migrations
      // once at server start, so a deploy never serves against an
      // old schema. Never during a build (NEXT_PHASE) — the build
      // must not touch the database — and never blocking boot: a
      // failure is logged loudly and the server carries on, and the
      // admin can run `npm run migrate` by hand. Idempotent: already
      // applied migrations are skipped.
      try {
        const { runMigrations } = await import("./scripts/migrate.mjs");
        await runMigrations();
      } catch (e) {
        console.error(
          "[DueMate] Migrations failed at startup (run `npm run migrate` by hand):",
          e instanceof Error ? e.message : e
        );
      }
      // v0.28.0 (OPS-4): a database seeded with sample logins and later
      // run without DUEMATE_SEED_DEMO_STAFF=true kept those accounts, whose
      // passwords are published, active. Only this step runs at boot, never
      // runStartupMaintenance: its phone rewrite would revoke real consents.
      try {
        const { disableStaleDemoAccounts } = await import("./lib/db.ts");
        await disableStaleDemoAccounts();
      } catch (e) {
        console.error(
          "[DueMate] Could not check for published sample accounts at startup:",
          e instanceof Error ? e.message : e
        );
      }
      const { runRetentionCleanup } = await import("./lib/retention.ts");
      await runRetentionCleanup().then(
        (r) => {
          if (r.transcriptsScrubbed > 0 || r.audioDeleted > 0) {
            console.log(
              `[DueMate] Retention cleanup: scrubbed ${r.transcriptsScrubbed} old call transcript(s), deleted ${r.audioDeleted} old audio file(s).`
            );
          }
        },
        (e) =>
          console.error(
            "[DueMate] Retention cleanup failed at startup (the admin can re-run it):",
            e instanceof Error ? e.message : e
          )
      );
      const retentionTimer = setInterval(() => {
        void runRetentionCleanup().catch(() => console.error("[DueMate] Scheduled retention failed. Check maintenance_runs."));
      }, 6 * 60 * 60 * 1000);
      retentionTimer.unref();
      // Promise expiry (v0.17.0, F-01): a LOCKED promise whose date
      // passed unpaid counts as BROKEN — expire them once at server
      // start. The lock and settle paths expire inside their own
      // transactions too, and the strip, cap sum and ledger derive
      // expiry, so nothing shows stale between runs. Same guards as
      // retention: never during a build, never blocking boot.
      try {
        const { expireOverduePromises } = await import("./lib/db.ts");
        const n = await expireOverduePromises();
        if (n > 0) {
          console.log(`[DueMate] Promise expiry: ${n} overdue promise(s) expired (now BROKEN).`);
        }
      } catch (e) {
        console.error(
          "[DueMate] Promise expiry failed at startup (expiry also runs inside lock/settle):",
          e instanceof Error ? e.message : e
        );
      }
    }
  }
}
