// CSRF token names (v0.19.0, item E10 — F-11, formerly deferred in
// v0.17.0). Kept in their own module with NO node imports so the
// browser-side helper (lib/csrf-client.ts) can import them without
// pulling node:crypto into the client bundle. lib/csrf.ts (server)
// imports these too — the names are defined exactly once, here.

/** The double-submit cookie the browser's JavaScript reads. */
export const CSRF_COOKIE = "duemate_csrf";
/** The header the browser sends the token back in. */
export const CSRF_HEADER = "x-csrf-token";
