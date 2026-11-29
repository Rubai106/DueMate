// Runs once when the Next.js server starts (Node runtime only).
// The startup jobs: warn loudly when RETAILER_LINK_SECRET is unset
// (v0.11.0, Phase 1 item 1b) or RECEIPT_HMAC_SECRET is unset
// (v0.11.0, Phase 3 item 3a) — in both cases the dev fallback secret
// is random per process, so a deployment without the secret would
// silently mint links / receipts that die on restart.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { warnRetailerLinkSecretFallback } = await import("./lib/retailer-links.ts");
    warnRetailerLinkSecretFallback();
    const { warnReceiptHmacSecretFallback } = await import("./lib/receipts.ts");
    warnReceiptHmacSecretFallback();
  }
}
