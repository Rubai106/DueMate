import { NextResponse } from "next/server";
import { listInvoices, listShops, getPermissions, lockedTotalForShop } from "@/lib/db";
import { canAskPayment } from "@/lib/rules";
import { groqChat } from "@/lib/groq";

export const runtime = "nodejs";

// One turn of the live voice call. A real LLM (Groq) converses in Bangla;
// the rules still rule — a disputed invoice or a do-not-call shop never
// reaches the model. The distributor's rules are injected into the system
// prompt, so the model negotiates inside them instead of agreeing to
// anything: the invoice amount, the retailer's weekly cap, the latest
// acceptable date, and the allowed installments. The model ends its reply
// with exactly one marker: [PROMISE:YYYY-MM-DD] (or
// [PROMISE:YYYY-MM-DD:amount] for a partial payment) when the retailer
// agreed a date, [DISPUTE] when they raise a problem with the goods/bill,
// otherwise [NONE]. The marker is stripped from the spoken text and
// returned as the action. On a dispute, the retailer's own last words are
// returned as the detail, so the dispute is raised in their words.
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const invoiceId = Number(body?.invoiceId);
  const history = Array.isArray(body?.history) ? body.history : [];
  const invoice = listInvoices().find((i) => i.id === invoiceId);
  if (!invoice) return NextResponse.json({ error: "invoice not found" }, { status: 404 });
  if (!canAskPayment(invoice.status === "DISPUTED")) {
    return NextResponse.json({ error: "Dispute open — the Gate blocks this call." }, { status: 409 });
  }
  if (invoice.status !== "OPEN") {
    return NextResponse.json({ error: `invoice is ${invoice.status.toLowerCase()}` }, { status: 409 });
  }
  const shop = listShops().find((s) => s.id === invoice.shop_id);
  const perms = getPermissions();
  if (shop && perms.get(shop.id) === false) {
    return NextResponse.json({ error: "No permission — calls blocked for this shop." }, { status: 403 });
  }

  // Distributor rules the model must negotiate inside.
  const locked = shop ? lockedTotalForShop(shop.id) : 0;
  const remainingRoom = shop ? Math.max(0, shop.weekly_cap - locked) : 0;
  const due = new Date(invoice.due_date + "T00:00:00Z");
  due.setUTCDate(due.getUTCDate() + 14);
  const latestDate = due.toISOString().slice(0, 10);
  const minInstallment = Math.ceil(invoice.amount / 3);

  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const weekAhead = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(now);
    d.setUTCDate(d.getUTCDate() + i + 1);
    return `${dayNames[d.getUTCDay()]} ${d.toISOString().slice(0, 10)}`;
  }).join(", ");
  const system = [
    `You are DueMate, a polite AI caller phoning a Bangladeshi retail shop about an unpaid wholesale invoice. Today is ${dayNames[now.getUTCDay()]} ${today}. The next seven days are: ${weekAhead}. Use these exact dates when the retailer names a weekday.`,
    `Shop: ${shop?.name}. Invoice: ${invoice.number}. Amount due: ৳${invoice.amount.toLocaleString("en-IN")}. Due date: ${invoice.due_date}.`,
    `Distributor rules you must stay inside — never agree beyond them: (1) never agree a payment date later than ${latestDate}; (2) the retailer may pay in up to 3 installments, but the first installment must be at least ৳${minInstallment.toLocaleString("en-IN")}; (3) the retailer's weekly promise cap leaves ৳${remainingRoom.toLocaleString("en-IN")} of room — never lock a promise larger than that; (4) never offer a discount or change the amount owed. If they ask for something outside these rules, say a person will check it.`,
    `Speak ONLY in Bangla (Bengali script), in short natural spoken sentences — one or two per reply. Never speak English except the invoice number.`,
    `Your goals, in order: greet and say you are DueMate calling with permission; ask them to confirm the balance is correct; if they confirm, ask when they can pay; accept a specific day/date they offer, or a partial payment of at least the minimum installment with a date; thank them and close politely.`,
    `If they say the goods were damaged, short, or the bill is wrong, apologise, say a person will review it, and do not press for payment.`,
    `Never threaten, never shame, never mention scores. If they ask you to stop calling, apologise and end.`,
    `End EVERY reply with exactly one marker on its own: [PROMISE:YYYY-MM-DD] if they agreed a payment date for the full amount, [PROMISE:YYYY-MM-DD:amount] if they agreed a partial amount on a date (amount in taka, whole number), [DISPUTE] if they raised a problem, otherwise [NONE]. The marker is not spoken.`,
  ].join("\n");

  const messages = [
    { role: "system", content: system },
    ...history
      .filter((h: { role?: string; content?: string }) => h && typeof h.content === "string")
      .map((h: { role: string; content: string }) => ({
        role: h.role === "assistant" ? "assistant" : "user",
        content: h.content,
      })),
  ];

  try {
    const raw = await groqChat(messages);
    const marker = raw.match(/\[(PROMISE:(\d{4}-\d{2}-\d{2})(?::(\d+))?|DISPUTE|NONE)\]/);
    const reply = raw.replace(/\[(PROMISE:\d{4}-\d{2}-\d{2}(?::\d+)?|DISPUTE|NONE)\]/g, "").trim();
    const lastUser = [...history]
      .reverse()
      .find((h: { role?: string; content?: string }) => h?.role === "user" && typeof h.content === "string");
    const action = !marker
      ? { type: "NONE" as const }
      : marker[1] === "DISPUTE"
        ? { type: "DISPUTE" as const, detail: (lastUser?.content as string | undefined) ?? "" }
        : marker[1] === "NONE"
          ? { type: "NONE" as const }
          : {
              type: "PROMISE" as const,
              date: marker[2],
              amount: marker[3] ? Number(marker[3]) : undefined,
            };
    return NextResponse.json({ reply, action });
  } catch {
    return NextResponse.json({ error: "The AI line is unavailable right now." }, { status: 502 });
  }
}
