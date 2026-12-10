// Browser-side half of CSRF (v0.19.0, item E10 — F-11). Reads the
// double-submit token cookie the middleware sets (lib/csrf.ts) and
// returns it as the header every protected fetch must carry. Import
// ONLY the names from lib/csrf-constants.ts — never lib/csrf.ts
// itself, which imports node:crypto and cannot go in the client
// bundle. Returns an empty object when there is no token cookie yet
// (the server then answers 403 and the page should be reloaded);
// every protected call site spreads csrfHeaders() into its headers.
import { CSRF_COOKIE, CSRF_HEADER } from "./csrf-constants";

/** The current CSRF token from the cookie, or null when none is set. */
export function csrfToken(): string | null {
  if (typeof document === "undefined") return null;
  const found = document.cookie
    .split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith(CSRF_COOKIE + "="));
  return found ? found.slice(CSRF_COOKIE.length + 1) : null;
}

/** `{ "x-csrf-token": <token> }`, or `{}` when no token cookie is set. */
export function csrfHeaders(): Record<string, string> {
  const token = csrfToken();
  return token ? { [CSRF_HEADER]: token } : {};
}
