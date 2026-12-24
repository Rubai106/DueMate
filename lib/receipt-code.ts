/** What a person typed or pasted, as a receipt code: a whole link gives its
 *  code, small letters become capitals (codes only have capitals). */
export function readReceiptCode(text: string): string {
  const link = /[?&]code=([^&#\s]+)/.exec(text)?.[1];
  let raw = link ?? text;
  if (link) { try { raw = decodeURIComponent(link); } catch { /* keep it as it was pasted */ } }
  const typed = raw.replace(/\s+/g, "").toUpperCase();
  // "#DM-K7M2…", "DM K7M2 QX9P …" and "DMK7M2…" are the same code: the receipt
  // prints it with a # and shows it in groups of four.
  const m = /^[^A-Z0-9]*DM[^A-Z0-9]*([A-Z0-9][A-Z0-9-]*)[^A-Z0-9]*$/.exec(typed), body = m?.[1].replace(/-/g, "") ?? "";
  return m && (body.length === 16 || /^#?DM-/.test(typed)) ? `DM-${body.length === 16 ? body : m[1]}` : typed;
}
/** The code in groups of four, so it can be compared with the paper. */
export function codeGroups(code: string): string[] {
  const m = /^(DM-)(.*)$/.exec(code);
  return m ? [m[1].slice(0, 2), ...(m[2].match(/.{1,4}/g) ?? [])] : code.match(/.{1,4}/g) ?? [];
}
