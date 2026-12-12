// Content-Security-Policy construction (v0.21.3, R4).
//
// v0.21.2 set a baseline CSP in next.config.mjs without script-src,
// because Next.js emits inline bootstrap scripts and a strict
// script-src needs a per-request nonce. The middleware now mints a
// nonce per request, passes it to Next on the request headers (Next
// stamps it onto its inline scripts), and sends this policy on the
// response:
//
// * script-src 'self' + nonce + 'strict-dynamic' — only scripts the
//   server stamped (and scripts they load) run. No 'unsafe-inline',
//   so an injected inline script does not execute. 'unsafe-eval' is
//   added in development only, where Next HMR needs it.
// * style-src keeps 'unsafe-inline': a few components set inline style
//   attributes (bar widths/heights), and attributes cannot carry a
//   nonce. Styles cannot run code; scripts are the strict part.
// * img-src allows data: for the retailer-link QR code generated in
//   the browser; media-src allows blob: for the LiveCall TTS audio.
// * frame-ancestors 'none' / object-src 'none' / base-uri / form-action
//   keep the v0.21.2 baseline (clickjacking, plugin, base-tag and
//   form-hijack protection).
//
// Pure string builder so tests can pin the policy without a server.
export function contentSecurityPolicy(nonce: string, isDev = false): string {
  const scriptSrc = [
    "'self'",
    `'nonce-${nonce}'`,
    "'strict-dynamic'",
    ...(isDev ? ["'unsafe-eval'"] : []),
  ].join(" ");
  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "media-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** A fresh CSP nonce. Hex from the platform CSPRNG; available in both
 *  the edge middleware runtime and Node. */
export function newCspNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
