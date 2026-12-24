// Dates in the words people use. Pure and client-safe; both dates are
// calendar dates (YYYY-MM-DD) in Dhaka.
import { formatDateBD } from "./dates.ts";

const at = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
/** Whole days from today to the date; negative once it has passed. */
export const daysFrom = (iso: string, today: string): number => Math.round((at(iso) - at(today)) / 86_400_000);

/** "today", "tomorrow", "in 4 days" — and "2 days late" for money that was
 *  due, or "2 days ago" with `late` false. */
export function dayWords(iso: string, today: string, late = true): string {
  const n = daysFrom(iso, today), gone = Math.abs(n);
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  return n > 0 ? `in ${n} days` : `${gone} day${gone === 1 ? "" : "s"} ${late ? "late" : "ago"}`;
}

export const weekday = (iso: string): string => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(at(iso)).getUTCDay()] ?? "";
/** "Sat, 26 Dec 2026" */
export const dayName = (iso: string): string => `${weekday(iso)}, ${formatDateBD(iso)}`;
