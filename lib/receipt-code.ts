/** What a person typed or pasted, as a receipt code: a whole link gives its
 *  code, small letters become capitals (codes only have capitals). */
export function readReceiptCode(text: string): string {
  const link = /[?&]code=([^&#\s]+)/.exec(text)?.[1];
  let raw = link ?? text;
  if (link) { try { raw = decodeURIComponent(link); } catch { /* keep it as it was pasted */ } }
  return raw.replace(/\s+/g, "").toUpperCase();
}
/** The code in groups of four, so it can be compared with the paper. */
export function codeGroups(code: string): string[] {
  const m = /^(DM-)(.*)$/.exec(code);
  return m ? [m[1].slice(0, 2), ...(m[2].match(/.{1,4}/g) ?? [])] : code.match(/.{1,4}/g) ?? [];
}
