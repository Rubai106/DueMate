// Public base-URL resolution (v0.10.0, item E): the receipt QR must encode
// an absolute URL on any deployed host, not only when NEXT_PUBLIC_APP_URL
// is set. Pure functions — no request object, no env access — so they are
// unit-testable without rendering the page (see tests/qr.test.ts).

export interface AppBaseUrlInput {
  /** NEXT_PUBLIC_APP_URL when set — always wins. */
  envUrl?: string | null;
  /** Request `host` header, e.g. "duemate.onrender.com" or "localhost:3000". */
  host?: string | null;
  /** First value of the `x-forwarded-proto` header, e.g. "https". */
  forwardedProto?: string | null;
  /** The request URL itself — its protocol is the fallback when no
   *  forwarded proto is present. */
  requestUrl?: string | null;
}

/** Resolve the app's public base URL (no trailing slash).
 *
 * Precedence: NEXT_PUBLIC_APP_URL first; otherwise the request's own host
 * + protocol — `x-forwarded-proto` first, then the request URL's protocol,
 * then a default of https on a deployed host (http only for localhost /
 * loopback). Returns "" when there is no host at all, so the caller can
 * fall back to a relative URL instead of inventing one. */
export function resolveAppBaseUrl(input: AppBaseUrlInput = {}): string {
  const env = (input.envUrl ?? "").trim().replace(/\/+$/, "");
  if (env) return env;
  const host = (input.host ?? "").trim();
  if (!host) return "";
  let proto = (input.forwardedProto ?? "").trim().split(",")[0].trim().toLowerCase();
  if (!proto && input.requestUrl) {
    try {
      proto = new URL(input.requestUrl).protocol.replace(":", "").toLowerCase();
    } catch {
      proto = "";
    }
  }
  if (!proto) {
    // No protocol anywhere: a deployed host is https; only a local host
    // (localhost / loopback) defaults to http.
    proto = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host) ? "http" : "https";
  }
  return `${proto}://${host}`;
}

/** Public base URL for a live request (v0.22.5). Behind a proxy
 *  (Render), req.url carries the internal host (localhost:10000), so
 *  links built from it are unopenable by retailers. NEXT_PUBLIC_APP_URL
 *  wins; otherwise the forwarded host/proto; req origin last resort. */
export function requestAppBaseUrl(req: Request): string {
  return resolveAppBaseUrl({
    envUrl: process.env.NEXT_PUBLIC_APP_URL,
    host: req.headers.get("host"),
    forwardedProto: req.headers.get("x-forwarded-proto"),
    requestUrl: req.url,
  }) || new URL(req.url).origin;
}

/** The public verify URL for one receipt code, from a resolved base. */
export function receiptVerifyUrl(baseUrl: string, code: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/receipts/verify?code=${code}`;
}
