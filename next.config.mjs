// v0.21.2 (final audit B13): baseline security headers on every response.
//
// * frame-ancestors 'none' / X-Frame-Options DENY — no page can be framed,
//   so the retailer's confirm, dispute and decline buttons and the staff
//   money actions cannot be clickjacked from another site.
// * nosniff — uploaded khata files and API JSON are never sniffed as HTML.
// * Referrer-Policy — no full URL leaves the site. The retailer pages get
//   no-referrer, so a one-time link token can never travel in a Referer.
// * Permissions-Policy — the microphone is allowed only for DueMate itself
//   (optional browser voice); camera and location are never used.
// * HSTS — browsers ignore it on plain-http localhost; on the deployed
//   https host it pins https.
// The Content-Security-Policy itself is set by the middleware
// (v0.21.3, R4): a strict script-src needs a per-request nonce for
// Next.js inline bootstrap scripts, which a static config header
// cannot carry. lib/csp.ts builds the policy, including the
// frame-ancestors 'none' baseline above.
const common = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), geolocation=(), microphone=(self)" },
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: common },
      { source: "/retailer/:path*", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
      { source: "/retailer", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
      { source: "/reset", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
      { source: "/invite", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
    ];
  },
};
export default nextConfig;
