// CSRF token minting (v0.19.0, item E10 — F-11). Edge-safe: uses the
// Web Crypto API, which exists in the Edge Runtime (middleware), in
// Node, and in the browser — deliberately NO node:crypto import, so
// this module can be imported by middleware.ts without breaking the
// production build (the Edge bundle cannot resolve `node:` schemes).
// lib/csrf.ts (server) re-exports this; the token format is 32 random
// bytes as 64 lowercase hex characters.
export function newCsrfToken(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
