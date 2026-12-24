// Shared date formatting — Bangladeshi human-readable dates (v0.11.16).
// Pure functions only (no node:* imports): safe to import from client
// components. Dates in the UI were mostly ISO (2026-12-19); the review
// asked for consistent Bangladeshi display instead.
// Every formatter here is made once and reused: a list of bills formats
// thousands of dates, and making the formatter is the slow part.
const both = (o: Intl.DateTimeFormatOptions) => ({ en: new Intl.DateTimeFormat("en-GB", { ...o, timeZone: "UTC" }), bn: new Intl.DateTimeFormat("bn-BD", { ...o, timeZone: "UTC" }) });
const SHORT = both({ day: "numeric", month: "short", year: "numeric" });
const LONG = both({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
const DHAKA_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" });
export function formatDateBD(iso: string, lang: "en" | "bn" = "en"): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  // v0.27.2: the Bangla retailer view gets Bangla month names too —
  // it used to keep English months inside Bangla sentences.
  return SHORT[lang === "bn" ? "bn" : "en"].format(d);
}

/** "Saturday, 12 December 2026" — for headings and confirmations. */
export function formatDateLongBD(iso: string, lang: "en" | "bn" = "en"): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return LONG[lang === "bn" ? "bn" : "en"].format(d);
}

/** Today as an ISO yyyy-mm-dd date on the Asia/Dhaka calendar
 *  (v0.12.0, §16 item 5): every promise/due-date decision must use
 *  the Dhaka date, never the UTC date — before 06:00 Dhaka the UTC
 *  date is still the previous day, which shifted promises and due
 *  dates by a day. `now` is injectable so tests can pin the clock. */
export function dhakaTodayISO(now: Date = new Date()): string {
  return DHAKA_DAY.format(now);
}

/** v0.28.0 (F16): the Asia/Dhaka calendar date of a timestamp. Cutting the
 *  first ten characters of a UTC timestamp shows the previous day for
 *  anything between midnight and 06:00 Dhaka. A date-only string (a DATE
 *  column) is already a calendar date and comes back unchanged; null gives
 *  "" and unreadable text comes back as it was. */
export function dhakaDateOf(timestamp: string | Date | null | undefined): string {
  if (!timestamp) return "";
  if (typeof timestamp === "string" && /^\d{4}-\d{2}-\d{2}$/.test(timestamp.trim())) return timestamp.trim();
  // Postgres text output ("2026-12-21 20:30:00+00") is not ISO until its
  // separator and short offset are filled in.
  const d = typeof timestamp === "string"
    ? new Date(timestamp.trim().replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00"))
    : timestamp;
  return Number.isNaN(d.getTime()) ? String(timestamp) : dhakaTodayISO(d);
}

/** Promise expiry (v0.17.0, final transformation, audit F-01): a LOCKED
 *  promise whose promised date has passed unpaid is expired — it counts
 *  as BROKEN for queue trust (owner decision 2026-12-08, "whatever is
 *  realistic"). `todayISO` is the Dhaka date. KEPT/BROKEN promises are
 *  never "expired" — they already closed, one way or the other. The
 *  same rule is used by the money strip, the cap sum, the ledger, and
 *  the Promises page, so a promise reads expired everywhere at once;
 *  expireOverduePromises() in lib/db.ts persists the same transition
 *  (status BROKEN + expired_at) for the history. */
export function isPromiseExpired(status: string, promisedDate: string, todayISO: string): boolean {
  return status === "LOCKED" && promisedDate < todayISO;
}

/** Default promise date (v0.11.16, review item 7; moved here from
 *  PromisePanel in v0.11.18 so plain node tests can import it — the
 *  component file pulls in next/navigation, which node cannot load):
 *  today + 3 days, computed at render time — never a hard-coded date,
 *  never in the past. `today` is injectable so tests can pin the
 *  clock. Dhaka-local arithmetic (v0.11.18, review small item): the
 *  old UTC arithmetic could return only two Dhaka days ahead before
 *  06:00, when the UTC date is still the previous day — the date is
 *  taken from the Dhaka calendar first, then 3 days are added. */
export function defaultPromiseDateISO(today: Date = new Date()): string {
  const dhaka = dhakaTodayISO(today);
  const [y, m, d] = dhaka.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 3)).toISOString().slice(0, 10);
}

/** Inline preview for a typed yyyy-mm-dd date (v0.16.0, P2 batch,
 *  audit J-P2-09): the long form ("Saturday, 12 December 2026")
 *  when the text is a real calendar date, null otherwise. Strict:
 *  2026-02-31 is not a date — `new Date` would roll it to 3 March —
 *  so the regex + Date.UTC round-trip runs first (the same check
 *  lib/rules.ts validatePromiseDate uses). Empty text is null too —
 *  the component shows no line for it, not an error.
 *  Correction to the audit's example: 2026-12-12 is a Saturday, not
 *  a Friday — verified with `date -d` (and the same wrong weekday in
 *  formatDateLongBD's old doc comment is fixed above). */
export function previewDate(value: string): string | null {
  const text = value.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return formatDateLongBD(text);
}
