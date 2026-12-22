// v0.26.0 — whether staff may contact a retailer right now, and why not.
//
// One answer for every page that shows a contact action (Retailers,
// the retailer page, Who to contact, the follow-up page) so the
// buttons, the flags and the server agree. The server routes enforce
// the same three rules through evaluateCollectionPolicy (opt-out and
// the contact window) and the phone checks in saveReview; this module
// only reads, it never writes.
//
// Rules, in the order they are shown:
//   opted_out      the retailer withdrew permission themselves (their
//                  link, or told staff) — no call, visit or bill link
//                  at our initiation. Recording a conversation THEY
//                  started stays possible ("They contacted us").
//   invalid_phone  a number is stored but is not a Bangladeshi mobile
//                  (e.g. "abc") — calls and WhatsApp are blocked until
//                  someone corrects it; visits and links still allowed.
//   no_phone       nothing stored — same as above, but nothing to fix.
//   outside_hours  outside the workspace contact window — nothing that
//                  reaches the retailer may start until it opens.
import { getPool } from "./db.ts";
import { NO_CONTACT_SQL, NO_CONTACT_AT_SQL } from "./consent.ts";
import { dhakaDateOf } from "./dates.ts";
import { isUsableBDPhone } from "./phones.ts";
import { resolveContactWindow, insideWindow, windowLabel, fmtMin, type ContactWindow } from "./contact-window.ts";

export type ContactBlockKey = "opted_out" | "invalid_phone" | "no_phone" | "outside_hours";

export interface ContactBlock {
  key: ContactBlockKey;
  /** Short label for a chip / flag. */
  label: string;
  /** One plain sentence: why, and what to do. */
  detail: string;
}

export interface ShopContactStatus {
  shopId: number;
  phone: string;
  phoneState: "ok" | "invalid" | "missing";
  optedOut: boolean;
  optedOutAt: string | null;
  window: ContactWindow;
  insideHours: boolean;
  blocks: ContactBlock[];
  /** A call (needs a usable phone, no opt-out, inside hours). */
  canCall: boolean;
  /** A visit we start or a bill link we send (no opt-out, inside hours). */
  canReach: boolean;
}

export function phoneState(phone: string | null | undefined): "ok" | "invalid" | "missing" {
  const raw = String(phone ?? "").trim();
  if (!raw) return "missing";
  return isUsableBDPhone(raw) ? "ok" : "invalid";
}

/** Pure: build the status from already-read facts (tests use this). */
export function buildContactStatus(input: {
  shopId: number; phone: string | null; optedOutAt: string | null;
  /** v0.28.0: opted out with no date on record. Defaults to optedOutAt. */
  optedOut?: boolean;
  /** v0.28.0: the record does not say who asked (an old or imported row). */
  unknownOrigin?: boolean;
  window: ContactWindow; now: Date;
}): ShopContactStatus {
  const ps = phoneState(input.phone);
  const inside = insideWindow(input.window, input.now);
  const opted = input.optedOut ?? !!input.optedOutAt;
  const blocks: ContactBlock[] = [];
  if (opted) blocks.push({ key: "opted_out", label: "Asked not to be contacted",
    detail: `${input.unknownOrigin ? "Contact is switched off by a record that does not say who asked, so it is treated as the retailer’s own request." : `The retailer withdrew permission${input.optedOutAt ? ` on ${dhakaDateOf(input.optedOutAt)}` : ""}.`} Do not call, visit or send links to ask about money. You can still record a conversation they start.` });
  if (ps === "invalid") blocks.push({ key: "invalid_phone", label: "Invalid phone number",
    detail: `The stored number “${String(input.phone).slice(0, 24)}” is not a Bangladeshi mobile number. Correct it before calling or sending on WhatsApp.` });
  if (ps === "missing") blocks.push({ key: "no_phone", label: "No phone number",
    detail: "No number on record. Visit the shop, or add a number when you have it." });
  if (!inside) blocks.push({ key: "outside_hours", label: `Outside contact hours`,
    detail: `Contact hours are ${windowLabel(input.window)} Bangladesh time. Try again at ${fmtMin(input.window.openMin)}.` });
  return {
    shopId: input.shopId, phone: String(input.phone ?? ""), phoneState: ps, optedOut: opted, optedOutAt: input.optedOutAt,
    window: input.window, insideHours: inside, blocks,
    canCall: !opted && ps === "ok" && inside,
    canReach: !opted && inside,
  };
}

export async function workspaceContactWindow(tenant: number): Promise<ContactWindow> {
  const r = await getPool().query("SELECT quiet_start_hour, quiet_end_hour FROM collection_policy_settings WHERE distributor_id=$1", [tenant]);
  return resolveContactWindow(r.rows[0] ?? null);
}

/** Status for several shops of one workspace (tenant-scoped). */
export async function contactStatusForShops(tenant: number, shopIds: number[], now: Date = new Date()): Promise<Map<number, ShopContactStatus>> {
  const out = new Map<number, ShopContactStatus>();
  const ids = [...new Set(shopIds.filter((n) => Number.isSafeInteger(n) && n > 0))];
  if (!ids.length) return out;
  const [window, rows] = await Promise.all([
    workspaceContactWindow(tenant),
    getPool().query(`SELECT s.id, s.phone, p.channel, ${NO_CONTACT_SQL} AS no_contact, ${NO_CONTACT_AT_SQL} AS no_contact_at
                       FROM shops s LEFT JOIN shop_permissions p ON p.shop_id = s.id
                      WHERE s.distributor_id = $1 AND s.id = ANY($2::int[])`, [tenant, ids]),
  ]);
  for (const r of rows.rows) {
    // v0.28.0 (F13): the same rule the policy uses, not a second copy of it.
    const optedOut = r.no_contact === true;
    const when = optedOut ? r.no_contact_at : null;
    const optedOutAt = when ? (when instanceof Date ? when.toISOString() : String(when)) : null;
    const unknownOrigin = optedOut && !/^(retailer|staff-toggle|contact-change)/.test(String(r.channel));
    out.set(Number(r.id), buildContactStatus({ shopId: Number(r.id), phone: r.phone, optedOutAt, optedOut, unknownOrigin, window, now }));
  }
  return out;
}
