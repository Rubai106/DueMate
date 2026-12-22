// v0.28.0 — the date field's rules, as pure functions (no React, no clock of
// their own) so plain node tests can pin them.
//
// A date-only value is a calendar day, not an instant: everything here works
// on the Y-M-D parts through Date.UTC, so no local or UTC offset can move it
// by a day. "Today" always comes from dhakaTodayISO (Asia/Dhaka).
import { formatDateBD } from "./dates.ts";

export type DateLang = "en" | "bn";

const pad = (n: number) => String(n).padStart(2, "0");
const BN_DIGITS = "০১২৩৪৫৬৭৮৯";
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
// Bangla month words by their first letters: ICU's short forms differ between
// browsers (জানু, সেপ, সেপ্ট…), so any longer spelling of the same month matches.
const MONTHS_BN = ["জান", "ফেব", "মার", "এপ", "মে", "জুন", "জুল", "আগ", "সেপ", "অক", "নভ", "ডিস"];

/** Canonical YYYY-MM-DD for real calendar parts, else null (31 Feb, month 13). */
export function toISO(y: number, m: number, d: number): string | null {
  if (!Number.isInteger(y) || y < 1900 || y > 9999) return null;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

export const isISODate = (v: string): boolean => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return m !== null && toISO(+m[1], +m[2], +m[3]) === v;
};

/** What a person typed → canonical ISO, or null. Day comes first, as it is
 *  written in Bangladesh: 25/12/2026, 25-12-2026, 25.12.2026, 25 Dec 2026,
 *  ২৫/১২/২০২৬, ২৫ ডিসেম্বর ২০২৬ — and 2026-12-25. Two-digit years are
 *  refused: guessing a century is worse than asking. */
export function parseDateInput(text: string): string | null {
  const s = text.normalize("NFC").replace(/[০-৯]/g, (c) => String(BN_DIGITS.indexOf(c))).replace(/\s+/g, " ").trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) return toISO(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2}) ?[/.-] ?(\d{1,2}) ?[/.-] ?(\d{4})$/.exec(s);
  if (m) return toISO(+m[3], +m[2], +m[1]);
  m = /^(\d{1,2}) ([^\d,]+?),? (\d{4})$/.exec(s);
  if (!m) return null;
  const word = m[2].toLowerCase().replace(/\.$/, "");
  const month = (/^[a-z]{3,9}$/.test(word) ? MONTHS : MONTHS_BN).findIndex((k) => word.startsWith(k.normalize("NFC"))) + 1;
  return month ? toISO(+m[3], month, +m[1]) : null;
}

/** How a stored date reads in the field: 25 Dec 2026 / ২৫ ডিসে, ২০২৬. Text
 *  that is not a date is shown exactly as typed, so it can be corrected. */
export function displayDate(value: string, lang: DateLang = "en"): string {
  return isISODate(value) ? formatDateBD(value, lang) : value;
}

export function addDaysISO(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Same day n months away, clamped to the month's last day (31 Jan → 28 Feb). */
export function addMonthsISO(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return `${first.getUTCFullYear()}-${pad(first.getUTCMonth() + 1)}-${pad(Math.min(d, last))}`;
}

/** Six weeks covering the month of `iso`, Sunday first (the working week in
 *  Bangladesh starts on Sunday). ISO strings compare as dates. */
export function monthWeeks(iso: string): string[][] {
  const first = iso.slice(0, 8) + "01";
  const start = addDaysISO(first, -new Date(first + "T00:00:00Z").getUTCDay());
  return Array.from({ length: 6 }, (_, w) => Array.from({ length: 7 }, (_, d) => addDaysISO(start, w * 7 + d)));
}

export const inRange = (iso: string, min?: string, max?: string): boolean => (!min || iso >= min) && (!max || iso <= max);

/** Why the field's text cannot be used, or null. Empty is not an error here —
 *  `required` handles that. */
export function dateProblem(value: string, opts: { min?: string; max?: string; lang?: DateLang } = {}): string | null {
  const { min, max, lang = "en" } = opts, v = value.trim(), bn = lang === "bn";
  if (v === "") return null;
  if (!isISODate(v)) return bn ? "সঠিক তারিখ নয় — ২৫/১২/২০২৬ এভাবে লিখুন বা ক্যালেন্ডার থেকে বাছুন।" : "Not a real date — type it like 25/12/2026 or pick it from the calendar.";
  if (min && v < min) return bn ? `${formatDateBD(min, "bn")} বা তার পরের তারিখ দিন।` : `Choose ${formatDateBD(min)} or later.`;
  if (max && v > max) return bn ? `${formatDateBD(max, "bn")} বা তার আগের তারিখ দিন।` : `Choose ${formatDateBD(max)} or earlier.`;
  return null;
}

/** Close-out period rule, shared by the field and the page: real dates, start
 *  strictly before end, end not in the future. */
export function periodProblem(from: string, to: string, today: string): string | null {
  if (!isISODate(from) || !isISODate(to)) return "Enter both dates as real calendar dates (for example 1 Dec 2026).";
  if (from > to) return `The start date (${formatDateBD(from)}) is after the end date (${formatDateBD(to)}). Swap them — the start must come first.`;
  if (from === to) return `Start and end are the same day (${formatDateBD(from)}). A close-out period needs the start before the end.`;
  if (to > today) return `The end date (${formatDateBD(to)}) is in the future. Choose today (${formatDateBD(today)}) or earlier.`;
  return null;
}
