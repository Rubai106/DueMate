// Shared date formatting — Bangladeshi human-readable dates (v0.11.16).
// Pure functions only (no node:* imports): safe to import from client
// components. Dates in the UI were mostly ISO (2026-12-19); the review
// asked for consistent Bangladeshi display instead.
export function formatDateBD(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** "Friday, 12 December 2026" — for headings and confirmations. */
export function formatDateLongBD(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** Today as an ISO yyyy-mm-dd date on the Asia/Dhaka calendar
 *  (v0.12.0, §16 item 5): every promise/due-date decision must use
 *  the Dhaka date, never the UTC date — before 06:00 Dhaka the UTC
 *  date is still the previous day, which shifted promises and due
 *  dates by a day. `now` is injectable so tests can pin the clock. */
export function dhakaTodayISO(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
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
