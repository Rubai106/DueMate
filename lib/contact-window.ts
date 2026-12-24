// v0.26.0 — the contact window, from ONE source.
//
// Before this, three places decided "may we contact now?" differently:
// the collection policy used the workspace row, else CALL_HOURS, else
// 20:00–09:00, but exempted bill links entirely when no row existed;
// the call gate used CALL_HOURS (default 09:00–20:00); and no page
// showed the window or used it to disable buttons. At 20:50 the links
// and buttons stayed live while calls were refused.
//
// Now every surface (policy engine, Settings, queue, retailer list,
// shop page, follow-up page) resolves the window here:
//   1. the workspace's own setting (collection_policy_settings), else
//   2. the server's CALL_HOURS_START / CALL_HOURS_END, else
//   3. 09:00–20:00 Asia/Dhaka.
// Times are minutes after midnight, Asia/Dhaka. Pure functions only, so
// tests can pin the boundaries without a database.

export interface ContactWindow {
  /** Minutes after midnight when contact may start (inclusive). */
  openMin: number;
  /** Minutes after midnight when contact must stop (exclusive). */
  closeMin: number;
  source: "workspace" | "server" | "default";
}

export const DEFAULT_WINDOW: ContactWindow = { openMin: 9 * 60, closeMin: 20 * 60, source: "default" };

export function parseHHMM(v: string | undefined | null): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(v ?? "").trim());
  if (!m) return null;
  const mins = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[2]) < 60 && mins >= 0 && mins < 1440 ? mins : null;
}

export function fmtMin(m: number): string {
  return `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** Resolve the window. `settings` is the workspace's
 *  collection_policy_settings row (or null); its quiet_start_hour is the
 *  window's close and quiet_end_hour its open. */
export function resolveContactWindow(
  settings: { quiet_start_hour?: unknown; quiet_end_hour?: unknown } | null | undefined,
  env: Record<string, string | undefined> = process.env
): ContactWindow {
  if (settings && settings.quiet_start_hour != null && settings.quiet_end_hour != null) {
    return { openMin: Number(settings.quiet_end_hour) * 60, closeMin: Number(settings.quiet_start_hour) * 60, source: "workspace" };
  }
  const open = parseHHMM(env.CALL_HOURS_START), close = parseHHMM(env.CALL_HOURS_END);
  // Equal start and end (e.g. 00:00–00:00) means no daily restriction.
  if (open !== null && close !== null) return { openMin: open, closeMin: close, source: "server" };
  return DEFAULT_WINDOW;
}

/** True when there is no daily restriction (equal start and end). */
export const isAllDay = (w: ContactWindow): boolean => w.openMin === w.closeMin;

/** v0.28.0: an unrestricted window reads "Any time" — it used to print
 *  "00:00–00:00", which looks like contact is never allowed. */
export function windowLabel(w: ContactWindow): string {
  if (isAllDay(w)) return "Any time";
  return `${fmtMin(w.openMin)}–${fmtMin(w.closeMin)}`;
}

// Made once: building a formatter costs far more than using it, and this
// runs for every bill of a list.
const DHAKA_CLOCK = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Dhaka", hour: "2-digit", minute: "2-digit", hour12: false,
});
/** Minutes after midnight in Asia/Dhaka (UTC+6, no DST). */
export function dhakaMinutesOf(now: Date): number {
  const parts = DHAKA_CLOCK.formatToParts(now);
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return h * 60 + m;
}

/** v0.28.0 — TEST ONLY. DUEMATE_TEST_CONTACT_TIME=HH:MM fixes the time of day
 *  the contact-window rule sees, so browser journeys run the same checks at
 *  3 am as at noon. It is honoured only on a disposable sample deployment:
 *  DUEMATE_DEMO_DATASET=true AND a database on this machine whose name ends
 *  in _demo. Anywhere else it is ignored here and refused at boot
 *  (lib/env-check.ts), so it can never open contact with real retailers. */
export function testContactMinutes(env: Record<string, string | undefined> = process.env): number | null {
  if (!env.DUEMATE_TEST_CONTACT_TIME || env.DUEMATE_DEMO_DATASET !== "true") return null;
  try {
    const u = new URL(env.DATABASE_URL ?? "");
    if (!/_demo$/.test(u.pathname) || !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) return null;
  } catch { return null; }
  return parseHHMM(env.DUEMATE_TEST_CONTACT_TIME);
}

/** The minute of the day every contact-window decision uses. */
export const contactMinutes = (now: Date): number => testContactMinutes() ?? dhakaMinutesOf(now);

/** Inside the window: open <= now < close (an overnight window, open
 *  after close, wraps midnight). */
export function insideWindow(w: ContactWindow, now: Date = new Date()): boolean {
  const t = contactMinutes(now);
  if (w.openMin === w.closeMin) return true;
  return w.openMin < w.closeMin ? t >= w.openMin && t < w.closeMin : t >= w.openMin || t < w.closeMin;
}

/** Quiet-window form the policy engine uses (quiet from close to open). */
export function asQuiet(w: ContactWindow): { start: number; end: number } {
  return { start: w.closeMin, end: w.openMin };
}

export function quietMessage(w: ContactWindow): string {
  return `Outside contact hours (${windowLabel(w)} Bangladesh time). Try again at ${fmtMin(w.openMin)}.`;
}
