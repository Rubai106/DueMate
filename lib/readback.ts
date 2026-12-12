// Commitment read-back (v0.21.2). One wording for every path that asks a
// retailer to confirm an amount and a date: the staff-led browser
// negotiation (lib/browser-turns.ts) and the retailer's own proposal on
// their link page (app/retailer/AgreementActions.tsx).
//
// Before: "৳5,000 টাকা (BDT), 2026-12-15 তারিখে" — a doubled currency, a
// machine date, no weekday and no reminder that a promise is not a payment.
// Now: the amount once, in the reader's digits; the date written out with
// its weekday (and the ISO date in brackets, so it can be checked against
// the receipt); and one sentence saying the balance only falls when the
// distributor confirms money received. Pure functions (only the shared taka
// formatter), so the client component can use it too.

import { formatTaka } from "./format.ts";

const BN_DIGITS = "০১২৩৪৫৬৭৮৯";

export function toBnDigits(value: string): string {
  return value.replace(/[0-9]/g, (d) => BN_DIGITS[Number(d)]);
}

/** "মঙ্গলবার, ১৫ ডিসেম্বর ২০২৬" / "Tuesday, 15 December 2026". The date is
 *  a calendar date, so it is formatted in UTC to avoid any timezone shift. */
export function longDate(dateISO: string, lang: "bn" | "en"): string {
  const d = new Date(`${dateISO}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateISO;
  const text = d.toLocaleDateString(lang === "bn" ? "bn-BD" : "en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  return lang === "bn" ? toBnDigits(text.replace(/,(?=\s*\S+$)/, "")) : text;
}

export function readBackAmount(amount: number, lang: "bn" | "en"): string {
  const money = formatTaka(Math.round(amount));
  return lang === "bn" ? toBnDigits(money) : money;
}

/** The question asked before a commitment is recorded. */
export function commitmentReadBack(amount: number, dateISO: string, lang: "bn" | "en"): string {
  const when = longDate(dateISO, lang);
  const money = readBackAmount(amount, lang);
  if (lang === "bn") {
    return (
      `আপনি ${when} (${toBnDigits(dateISO)}) তারিখে ${money} দেওয়ার প্রতিশ্রুতি দিচ্ছেন। ` +
      "এটি একটি প্রতিশ্রুতি, পরিশোধ নয় — পরিবেশক টাকা পেয়ে নিশ্চিত না করা পর্যন্ত আপনার বকেয়া কমবে না। " +
      "আপনি কি এই পরিমাণ ও তারিখ নিশ্চিত করছেন?"
    );
  }
  return (
    `You are promising to pay ${money} on ${when} (${dateISO}). ` +
    "This is a promise, not a payment — your balance only goes down when the distributor confirms the money was received. " +
    "Do you confirm this amount and date?"
  );
}

/** The sentence shown once a commitment is recorded. */
export function commitmentRecorded(amount: number, dateISO: string, lang: "bn" | "en"): string {
  const when = longDate(dateISO, lang);
  const money = readBackAmount(amount, lang);
  return lang === "bn"
    ? `আপনি ${when} তারিখে ${money} দেওয়ার প্রতিশ্রুতি নিশ্চিত করেছেন। এটি পরিশোধ হিসেবে গণ্য হয়নি।`
    : `You confirmed a promise to pay ${money} on ${when}. It has not been counted as a payment.`;
}
