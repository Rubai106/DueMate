/** Who a customer contacts, from DUEMATE_SUPPORT_CONTACT (a phone number or an
 *  email address). Null until the operator sets one: never an invented contact. */
export function supportContact(env: NodeJS.ProcessEnv = process.env): { text: string; href: string } | null {
  const text = (env.DUEMATE_SUPPORT_CONTACT ?? "").trim();
  if (/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(text)) return { text, href: `mailto:${text}` };
  if (/^\+?[\d\s-]{6,20}$/.test(text)) return { text, href: `tel:${text.replace(/[^\d+]/g, "")}` };
  return null;
}
