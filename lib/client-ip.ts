// Client IP for abuse controls (v0.21.1).
//
// The v0.21.0 signup limiter took the FIRST X-Forwarded-For entry. That
// entry is whatever the client typed: `X-Forwarded-For: 1.2.3.4` from a
// script gives it a fresh "IP" on every request, so the per-IP cap never
// binds. A reverse proxy APPENDS the address it saw, so the only entries
// we can trust are the last N, where N is the number of proxies we
// actually run behind.
//
// DUEMATE_TRUSTED_PROXY_HOPS (default 1 — one platform load balancer in
// front of the app, the render.yaml topology) says how many trailing
// entries were written by our own proxies; the client address is the
// entry just before them, i.e. entry [len - hops]. With hops = 0 the
// header is ignored entirely (direct exposure, local development) and
// the limiter falls back to per-mobile and global caps only.
//
// This is an assumption about the hosting topology, not a fact checked
// here: a deployer behind two proxies (e.g. Cloudflare in front of
// Render) must set DUEMATE_TRUSTED_PROXY_HOPS=2. DEPLOY.md says so.

export function trustedProxyHops(env: Record<string, string | undefined> = process.env): number {
  const raw = Number.parseInt(env.DUEMATE_TRUSTED_PROXY_HOPS ?? "1", 10);
  if (!Number.isFinite(raw) || raw < 0) return 1;
  return Math.min(raw, 5);
}

/** The best client address the trusted proxy chain lets us know, or ''
 *  when we cannot know it. Never throws. */
export function clientIpFromHeaders(
  headers: Headers,
  hops: number = trustedProxyHops()
): string {
  if (hops <= 0) return "";
  const forwarded = headers.get("x-forwarded-for") ?? "";
  const parts = forwarded
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return "";
  // Fewer entries than trusted hops means the request did not pass through
  // the proxy chain we expect; take the left-most (the furthest the chain
  // saw) rather than nothing, so a misconfigured hop count degrades to the
  // old behaviour instead of disabling the per-IP cap.
  const index = Math.max(0, parts.length - hops);
  const candidate = parts[index] ?? "";
  // Keep only characters an IPv4/IPv6 literal can contain; anything else
  // is a forged or malformed value and is not used as a rate-limit key.
  return /^[0-9a-fA-F:.]{2,45}$/.test(candidate) ? candidate : "";
}
