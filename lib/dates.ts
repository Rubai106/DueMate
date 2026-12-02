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
