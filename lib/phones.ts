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
