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
  }
}
