// Bangladeshi phone canonicalisation — pure functions, no node:*
// imports, so this module is safe to import from client components and
// from plain node --test alike.
//
// Canonical form is the 11-digit local form: 01XXXXXXXXX (an 01 prefix
// followed by 9 digits). Every shop phone is stored in this form at
// write time (createShop, the import confirm route, the seed), so the
// cross-distributor Promise Lock sum — which matches retailers by phone
// — sees +88017…, 88017… and 017… as the same retailer. Invalid
// numbers pass through unchanged, never crash: a bad phone is a data
// problem for a human to fix, not an exception at write time.

/** Strip spaces, dashes and brackets, then fold +880/880 to the local
 *  01… form. Returns the input (trimmed) unchanged when it does not
 *  look like a Bangladeshi mobile number. */
export function canonicaliseBDPhone(phone: string): string {
  const raw = String(phone ?? "").trim();
  if (!raw) return "";
  const digits = raw.replace(/[\s\-()]/g, "");
  // +8801XXXXXXXXX (14 chars) -> 01XXXXXXXXX
  if (/^\+8801\d{9}$/.test(digits)) return "0" + digits.slice(4);
  // 8801XXXXXXXXX (13 digits) -> 01XXXXXXXXX
  if (/^8801\d{9}$/.test(digits)) return "0" + digits.slice(3);
  // 01XXXXXXXXX (11 digits) is already canonical.
  if (/^01\d{9}$/.test(digits)) return digits;
  // Anything else (landline, short code, foreign number, garbage) is
  // stored as-is — never crash, never silently rewrite it.
  return raw;
}

/** wa.me form of a Bangladeshi number: 01XXXXXXXXX -> 8801XXXXXXXXX
 *  (international form WITHOUT the '+', exactly what wa.me wants).
 *  Folds +880/880 spellings through canonicaliseBDPhone first, so a
 *  shop phone stored in any of the three forms still opens the right
 *  WhatsApp chat. Returns null when there is no usable BD mobile
 *  number — the caller disables the WhatsApp button instead of
 *  building a link to a wrong number. Pure and client-safe. */
export function toWaMeNumber(phone: string | null | undefined): string | null {
  const canonical = canonicaliseBDPhone(phone ?? "");
  if (!/^01[3-9]\d{8}$/.test(canonical)) return null;
  return "880" + canonical.slice(1);
}

/** True when the phone can actually be called or messaged: the
 *  canonical form is a Bangladeshi mobile, 01 followed by 9 digits.
 *  A shop with no phone is legitimate — this is a warning, never a
 *  block — but a shop that fails this check can never receive a call
 *  or a WhatsApp message, and the failure used to surface only at
 *  call time, mid-queue (audit J-P1-14). */
export function isUsableBDPhone(phone: string | null | undefined): boolean {
  // Bangladeshi mobile prefixes are 013–019; 010/011/012 are not
  // mobile numbers and can never receive a call or WhatsApp message.
  return /^01[3-9]\d{8}$/.test(canonicaliseBDPhone(phone ?? ""));
}

/** Plain-language refusal for a typed phone that is not a Bangladeshi
 *  mobile. Empty stays allowed (a shop with no phone is legitimate and
 *  only warned about); a non-empty wrong number is refused at entry so
 *  a typo is fixed now, not discovered mid-queue. */
export const PHONE_FORMAT_ERROR =
  "Enter a valid Bangladeshi mobile number — 11 digits starting 013–019 (for example 01712345678), or +880 followed by the number. Leave it blank if you do not have the shop's number yet.";

/** The one-line flag shown wherever an unusable phone matters. */
export const PHONE_WARNING = "No usable phone — calls + WhatsApp off";

/** v0.17.0, F-08: the flag shown when a shop is created with a phone
 *  another shop already uses. Retailer identity IS the canonical
 *  phone (see lib/db.ts lockedTotalForShop): two shops sharing one
 *  number share one weekly promise cap, across distributors. The
 *  warning says so at creation — a shared family phone or a
 *  reassigned number is a real merge, not a typo to ignore. */
export const DUPLICATE_PHONE_WARNING =
  "Another shop already uses this phone number. This shop was added, but both shops count as the same retailer and share one weekly limit — if this is a different retailer, correct the number on the shop profile.";

/** Full wa.me send link for a message, or null when the shop has no
 *  usable phone. The message goes through encodeURIComponent verbatim
 *  — the link inside it is never altered, only encoded. */
export function whatsappUrl(phone: string | null | undefined, text: string): string | null {
  const number = toWaMeNumber(phone);
  if (!number) return null;
  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
}
