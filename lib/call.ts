// The call brain, shared by the browser demo (/api/call/respond) and the
// real phone call (/api/call/twiml). One place builds the distributor-rules
// system prompt and parses the model's [PROMISE:…] / [DISPUTE] / [NONE]
// marker, so the phone call negotiates inside exactly the same rules as
// the browser demo. Nothing in here touches Twilio or the network except
// the Groq call itself.
import {
  listInvoices,
  listShops,
  getPermissions,
  lockedTotalForShop,
  lockPromiseAtomic,
  type InvoiceRow,
  type ShopRow,
} from "./db.ts";
import { canAskPayment, validatePromiseAmount } from "./rules.ts";
import { groqChat } from "./groq.ts";

export interface CallTurn {
  role: "assistant" | "user";
  content: string;
}

export type CallAction =
  | { type: "NONE" }
  | { type: "PROMISE"; date: string; amount?: number }
  | { type: "DISPUTE"; detail?: string };

export type CallGate =
  | { ok: true; invoice: InvoiceRow; shop: ShopRow | undefined }
  | { ok: false; status: number; error: string };

/** The gates every call must pass, in order: the invoice must exist, be
 *  OPEN, have no open dispute, and the shop must allow calls. The
 *  do-not-call permission is checked BEFORE any model call and BEFORE any
 *  Twilio call — a blocked shop never reaches either.
 *
 *  DEFAULT-DENY (v0.11.0, Phase 2 item 2d): a shop is callable ONLY
 *  with an explicit permission record saying so. A shop with NO record
 *  at all — or an explicit false — gets 403. Silence is not consent. */
export function canPhoneCall(invoiceId: number): CallGate {
  const invoice = listInvoices().find((i) => i.id === invoiceId);
  if (!invoice) return { ok: false, status: 404, error: "invoice not found" };
  if (!canAskPayment(invoice.status === "DISPUTED")) {
    return { ok: false, status: 409, error: "Dispute open — the Gate blocks this call." };
  }
  if (invoice.status !== "OPEN") {
    return { ok: false, status: 409, error: `invoice is ${invoice.status.toLowerCase()}` };
  }
  const shop = listShops().find((s) => s.id === invoice.shop_id);
  const perms = getPermissions();
  if (!shop || perms.get(shop.id) !== true) {
    return { ok: false, status: 403, error: "No permission — calls blocked for this shop." };
  }
  return { ok: true, invoice, shop };
}

/** Distributor rules the model must negotiate inside: the invoice amount,
 *  the retailer's weekly cap room, the latest acceptable date, and the
 *  allowed installments. */
export function buildCallSystem(invoice: InvoiceRow, shop: ShopRow | undefined, now: Date = new Date()): string {
  // Weekly room (v0.11.0, Phase 2 item 2a): the room under the cap is
  // measured against LOCKED promises in the CURRENT ISO week only — a
  // promise for next week consumes none of this week's room.
  const todayISO = now.toISOString().slice(0, 10);
  const locked = shop ? lockedTotalForShop(shop.id, todayISO) : 0;
  const remainingRoom = shop ? Math.max(0, shop.weekly_cap - locked) : 0;
  const due = new Date(invoice.due_date + "T00:00:00Z");
  due.setUTCDate(due.getUTCDate() + 14);
  const latestDate = due.toISOString().slice(0, 10);
  const minInstallment = Math.ceil(invoice.amount / 3);

  const today = now.toISOString().slice(0, 10);
  const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const weekAhead = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(now);
    d.setUTCDate(d.getUTCDate() + i + 1);
    return `${dayNames[d.getUTCDay()]} ${d.toISOString().slice(0, 10)}`;
  }).join(", ");
  return [
    `You are DueMate, a polite AI caller phoning a Bangladeshi retail shop about an unpaid wholesale invoice. Today is ${dayNames[now.getUTCDay()]} ${today}. The next seven days are: ${weekAhead}. Use these exact dates when the retailer names a weekday.`,
    `Shop: ${shop?.name}. Invoice: ${invoice.number}. Amount due: ৳${invoice.amount.toLocaleString("en-IN")}. Due date: ${invoice.due_date}.`,
    `Distributor rules you must stay inside — never agree beyond them: (1) never agree a payment date later than ${latestDate}; (2) the retailer may pay in up to 3 installments, but the first installment must be at least ৳${minInstallment.toLocaleString("en-IN")}; (3) the retailer's weekly promise cap leaves ৳${remainingRoom.toLocaleString("en-IN")} of room — never lock a promise larger than that; (4) never offer a discount or change the amount owed. If they ask for something outside these rules, say a person will check it.`,
    `Speak ONLY in Bangla (Bengali script), in short natural spoken sentences — one or two per reply. Never speak English except the invoice number.`,
    `Your goals, in order: greet and say you are DueMate calling with permission; ask them to confirm the balance is correct; if they confirm, ask when they can pay; accept a specific day/date they offer, or a partial payment of at least the minimum installment with a date; thank them and close politely.`,
    `If they say the goods were damaged, short, or the bill is wrong, apologise, say a person will review it, and do not press for payment.`,
    `Never threaten, never shame, never mention scores. If they ask you to stop calling, apologise and end.`,
    `End EVERY reply with exactly one marker on its own: [PROMISE:YYYY-MM-DD] if they agreed a payment date for the full amount, [PROMISE:YYYY-MM-DD:amount] if they agreed a partial amount on a date (amount in taka, whole number), [DISPUTE] if they raised a problem, otherwise [NONE]. The marker is not spoken.`,
  ].join("\n");
}

/** Parse the model's marker off a raw reply. The marker is stripped from
 *  the spoken text; a dispute carries the retailer's own last words. */
export function parseCallAction(raw: string, history: CallTurn[]): { reply: string; action: CallAction } {
  const marker = raw.match(/\[(PROMISE:(\d{4}-\d{2}-\d{2})(?::(\d+))?|DISPUTE|NONE)\]/);
  const reply = raw.replace(/\[(PROMISE:\d{4}-\d{2}-\d{2}(?::\d+)?|DISPUTE|NONE)\]/g, "").trim();
  const lastUser = [...history]
    .reverse()
    .find((h) => h?.role === "user" && typeof h.content === "string");
  const action: CallAction = !marker
    ? { type: "NONE" }
    : marker[1] === "DISPUTE"
      ? { type: "DISPUTE", detail: lastUser?.content ?? "" }
      : marker[1] === "NONE"
        ? { type: "NONE" }
        : {
            type: "PROMISE",
            date: marker[2],
            amount: marker[3] ? Number(marker[3]) : undefined,
          };
  return { reply, action };
}

/** One turn of the call: gates first, then the model. Returns the spoken
 *  reply (marker stripped) and the parsed action. */
export async function runCallTurn(
  invoiceId: number,
  history: CallTurn[]
): Promise<{ ok: true; reply: string; action: CallAction } | { ok: false; status: number; error: string }> {
  const gate = canPhoneCall(invoiceId);
  if (!gate.ok) return gate;
  const { invoice, shop } = gate;
  const messages = [
    { role: "system", content: buildCallSystem(invoice, shop) },
    ...history
      .filter((h) => h && typeof h.content === "string")
      .map((h) => ({ role: h.role === "assistant" ? "assistant" : "user", content: h.content })),
  ];
  try {
    const raw = await groqChat(messages);
    return { ok: true, ...parseCallAction(raw, history) };
  } catch {
    return { ok: false, status: 502, error: "The AI line is unavailable right now." };
  }
}

/** Fallback greeting when the model cannot be reached (Groq down): the
 *  phone call still starts with a real Bangla greeting instead of dying. */
export function greetingFallback(invoice: InvoiceRow, shop: ShopRow | undefined): string {
  return `আসসালামু আলাইকুম, আমি DueMate থেকে বলছি। ${shop?.name ?? "আপনার দোকানের"} ${invoice.number} নম্বর চালানে ৳${invoice.amount.toLocaleString("en-IN")} বাকি আছে। হিসাবটা কি ঠিক আছে?`;
}

// Phrases (Bangla + English) that mean "stop calling me". Checked against
// the retailer's transcribed words on every phone turn; a match flips the
// shop's call permission off and ends the call.
const STOP_PHRASES = [
  "আর ফোন করবেন না",
  "আর কল করবেন না",
  "ফোন করবেন না",
  "কল করবেন না",
  "আর ডাকবেন না",
  "ফোন দিবেন না",
  "don't call",
  "do not call",
  "stop calling",
  "never call",
];

export function isStopRequest(text: string): boolean {
  const lower = text.toLowerCase();
  return STOP_PHRASES.some((p) => lower.includes(p));
}

// Calls only inside agreed hours, default 09:00–20:00 Asia/Dhaka.
// Overridable with CALL_HOURS_START / CALL_HOURS_END ("HH:MM"). An
// overnight window (start after end) is handled: 22:00–06:00 means
// 22:00–24:00 or 00:00–06:00.
export function callHours(): { start: string; end: string } {
  const start = process.env.CALL_HOURS_START ?? "09:00";
  const end = process.env.CALL_HOURS_END ?? "20:00";
  return { start, end };
}

export function withinCallHours(now: Date = new Date()): boolean {
  const { start, end } = callHours();
  const hhmm = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(now);
  if (start <= end) return hhmm >= start && hhmm < end;
  return hhmm >= start || hhmm < end;
}

/** Lock a promise the retailer agreed on the phone, under the same rules
 *  as the Promise Lock API: amount never above the invoice, never above
 *  the remaining weekly-cap room (the ISO week of the agreed date).
 *  The check + insert are one atomic transaction (lockPromiseAtomic) —
 *  a failed lock is reported, never silently forced. */
export function lockAgreedPromise(
  invoiceId: number,
  date: string,
  amount?: number
): { ok: true; promiseId: number } | { ok: false; error: string } {
  const gate = canPhoneCall(invoiceId);
  if (!gate.ok) return { ok: false, error: gate.error };
  const { invoice, shop } = gate;
  const amt = amount && amount > 0 ? Math.min(amount, invoice.amount) : invoice.amount;
  const amountError = validatePromiseAmount(amt, invoice.amount);
  if (amountError) return { ok: false, error: amountError };
  if (!shop) return { ok: false, error: "shop not found" };
  const lock = lockPromiseAtomic(invoiceId, amt, date);
  if (!lock.ok) {
    return {
      ok: false,
      error:
        lock.error === "Exceeds the retailer's weekly cap"
          ? "The agreed amount exceeds the retailer's weekly cap — a person will check it."
          : lock.error,
    };
  }
  return { ok: true, promiseId: lock.promiseId };
}
