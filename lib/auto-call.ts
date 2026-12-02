// The calling server's brain (v0.11.14): which invoices the worker
// may dial on its own, and the tick that dials them. Plain functions
// over the DB — no Next.js imports, so they are unit-testable under
// plain node. The worker reuses the existing outbound flow
// (lib/phone.ts requestPhoneCall) and the existing call log, so an
// auto-call is the same call a staff tap makes, only placed by the
// server. Every attempt is logged — a dial that never reaches Twilio
// is a failed row with its real reason, never a silent nothing and
// never a pretend success.
import {
  listDistributors,
  listInvoices,
  listShops,
  listPromises,
  getAutoCallSettings,
  getDb,
  recordCall,
  reserveAutoCallSlot,
  type AutoCallSettings,
  type InvoiceRow,
  type ShopRow,
} from "./db.ts";
import { canPhoneCall } from "./call.ts";
import { twilioConfigured, twilioConfig } from "./twilio.ts";
import { requestPhoneCall } from "./phone.ts";

export type { AutoCallSettings };
export { DEFAULT_AUTO_CALL_SETTINGS } from "./db.ts";

/** Dhaka calendar date (YYYY-MM-DD) for a moment. created_at is UTC
 *  (SQLite datetime('now')), so "today" for the once-per-day rule is
 *  the Dhaka date, not the UTC one. */
export function dhakaDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Dhaka clock (HH:MM) for a moment. */
export function dhakaTime(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(now);
}

/** Inside the auto-call window? Same overnight handling as
 *  withinCallHours in lib/call.ts: 22:00–06:00 means 22:00–24:00 or
 *  00:00–06:00. */
export function withinAutoCallWindow(now: Date = new Date(), settings?: AutoCallSettings): boolean {
  const s = settings ?? getAutoCallSettings();
  const hhmm = dhakaTime(now);
  if (s.windowStart <= s.windowEnd) return hhmm >= s.windowStart && hhmm < s.windowEnd;
  return hhmm >= s.windowStart || hhmm < s.windowEnd;
}

/** An active, unexpired promise covering this invoice: LOCKED with a
 *  promised date of today or later. KEPT/BROKEN promises and promises
 *  whose date has passed do not block — the retailer already broke
 *  their word, or kept it. */
export function hasActivePromise(invoiceId: number, todayISO?: string): boolean {
  const today = todayISO ?? dhakaDate();
  return listPromises().some(
    (p) => p.invoice_id === invoiceId && p.status === "LOCKED" && p.promised_date >= today
  );
}

/** Auto-calls already placed for this invoice on this Dhaka date —
 *  the once-per-day rule counts attempts, not successes, so a failed
 *  dial does not get retried until tomorrow either. created_at is UTC,
 *  so the date is shifted +6h into Dhaka inside SQLite. */
export function autoCallsToday(invoiceId: number, todayISO?: string): number {
  const today = todayISO ?? dhakaDate();
  const row = getDb()
    .prepare(
      "SELECT COUNT(*) AS n FROM calls WHERE invoice_id = ? AND source = 'auto' AND date(created_at, '+6 hours') = ?"
    )
    .get(invoiceId, today) as unknown as { n: number };
  return row.n;
}

export interface AutoCallCandidate {
  invoice: InvoiceRow;
  shop: ShopRow | undefined;
  daysOverdue: number;
}

export interface AutoCallSkip {
  invoice: InvoiceRow;
  shop: ShopRow | undefined;
  reason: string;
}

export interface AutoCallSelection {
  due: AutoCallCandidate[];
  skipped: AutoCallSkip[];
}

/** Which invoices the calling server may dial right now, and why the
 *  rest are skipped. Gates, in order: the invoice is OPEN (settled is
 *  never due, and the shared gate also blocks disputes and
 *  do-not-call shops — canPhoneCall is the same gate the manual Call
 *  by phone button uses), it is at least `daysOverdue` days past its
 *  due date, no active unexpired promise covers it, and it has not
 *  already had `maxPerDay` auto-calls today. The skip reasons are
 *  returned, not swallowed, so the live view can show why an invoice
 *  was not called. */
export function selectAutoCallCandidates(
  now: Date = new Date(),
  settings?: AutoCallSettings,
  distributorId?: number
): AutoCallSelection {
  const s = settings ?? getAutoCallSettings(distributorId);
  const today = dhakaDate(now);
  const due: AutoCallCandidate[] = [];
  const skipped: AutoCallSkip[] = [];
  for (const invoice of listInvoices(distributorId)) {
    const shop = listShops().find((sh) => sh.id === invoice.shop_id);
    if (invoice.status === "SETTLED") {
      skipped.push({ invoice, shop, reason: "settled" });
      continue;
    }
    // Days past due, in whole Dhaka calendar days. Negative = not due yet.
    const dueMs = Date.parse(invoice.due_date + "T00:00:00+06:00");
    const todayMs = Date.parse(today + "T00:00:00+06:00");
    const daysOverdue = Math.floor((todayMs - dueMs) / 86400000);
    if (daysOverdue < s.daysOverdue) {
      skipped.push({
        invoice,
        shop,
        reason: daysOverdue < 0 ? "not due yet" : `only ${daysOverdue} day${daysOverdue === 1 ? "" : "s"} overdue`,
      });
      continue;
    }
    const gate = canPhoneCall(invoice.id);
    if (!gate.ok) {
      skipped.push({ invoice, shop, reason: gate.error });
      continue;
    }
    if (hasActivePromise(invoice.id, today)) {
      skipped.push({ invoice, shop, reason: "active promise — retailer already agreed a date" });
      continue;
    }
    if (autoCallsToday(invoice.id, today) >= s.maxPerDay) {
      skipped.push({ invoice, shop, reason: `already called ${s.maxPerDay} time${s.maxPerDay === 1 ? "" : "s"} today` });
      continue;
    }
    due.push({ invoice, shop, daysOverdue });
  }
  // Most overdue first — the queue the worker drains in order.
  due.sort((a, b) => b.daysOverdue - a.daysOverdue);
  return { due, skipped };
}

export interface AutoCallTickResult {
  ran: boolean;
  reason?: string;
  attempted: number;
  placed: number;
  failed: number;
  attempts: { invoiceId: number; invoiceNumber: string; status: string; outcome: string; sid: string }[];
}

/** One run of the calling server. `dial` defaults to the real
 *  outbound flow (requestPhoneCall with source 'auto'); tests inject
 *  a stub. When Twilio is not configured the attempt is still logged
 *  — status 'failed', outcome 'no_provider' — so the dashboard shows
 *  the call queued and failing with its real reason instead of
 *  pretending it happened. A dial that throws (Twilio 502) is logged
 *  the same way with outcome 'failed'. Returns the counts the tick
 *  endpoint reports.
 *
 * v0.11.17, per-distributor calling hours: the tick runs each
 * distributor on its own settings (enabled, window, days-overdue,
 * max-per-day). When `distributorId` is given, the tick dials ONLY
 * the due invoices of that distributor, and the attempts it returns
 * carry only the invoice numbers of that distributor. That is the
 * staff-triggered path (the dashboard "Run now" button): a staff
 * member must never dial the retailers of another distributor or
 * report their invoice numbers back. With no distributor id the
 * tick is the server worker, triggered by its ping secret, and runs
 * every distributor in turn on its own settings.
 *
 * v0.11.18, review P1 — concurrent ticks: before dialling an invoice
 * the tick reserves that invoice's daily call slot atomically
 * (reserveAutoCallSlot). A second tick overlapping this one — the
 * external ping and a staff "Run now" at the same moment — finds the
 * slot taken and skips the invoice instead of dialling it too. The
 * skipped invoice is reported as a skipped attempt, never as a
 * failed call: no call was placed. */
export async function runAutoCallTick(
  now: Date = new Date(),
  dial?: (invoiceId: number, req: Request) => Promise<{ status: number; body: Record<string, unknown> }>,
  distributorId?: number
): Promise<AutoCallTickResult> {
  // v0.11.17, per-distributor calling hours: each distributor runs on
  // its own settings (enabled, window, days-overdue, max-per-day). A
  // staff tick runs only that distributor; the server worker (no
  // distributor id) runs every distributor in turn, collecting each
  // due list on its own settings before dialling any of them.
  const distributorIds =
    distributorId === undefined
      ? listDistributors().map((d) => d.id)
      : [distributorId];
  const attempts: AutoCallTickResult["attempts"] = [];
  let placed = 0;
  let failed = 0;
  let attempted = 0;
  let ran = false;
  let firstReason: string | undefined;
  const dialFn = dial ?? ((invoiceId: number, req: Request) => requestPhoneCall(invoiceId, req, undefined, "auto"));
  const allDue: (AutoCallCandidate & { maxPerDay: number })[] = [];
  for (const id of distributorIds) {
    const settings = getAutoCallSettings(id);
    if (!settings.enabled) {
      firstReason ??= "auto-call is disabled";
      continue;
    }
    if (!withinAutoCallWindow(now, settings)) {
      firstReason ??= `outside the auto-call window (${settings.windowStart}–${settings.windowEnd} Asia/Dhaka)`;
      continue;
    }
    ran = true;
    const { due } = selectAutoCallCandidates(now, settings, id);
    attempted += due.length;
    allDue.push(...due.map((d) => ({ ...d, maxPerDay: settings.maxPerDay })));
  }
  if (!ran) {
    return { ran: false, reason: firstReason ?? "auto-call is disabled", attempted: 0, placed: 0, failed: 0, attempts: [] };
  }
  const today = dhakaDate(now);
  for (const item of allDue) {
    const { invoice } = item;
    // v0.11.18, review P1: reserve the day's slot BEFORE contacting
    // Twilio. Without this, two ticks overlapping in time both pass
    // the daily-limit check (no call recorded yet) and both dial.
    if (!reserveAutoCallSlot(invoice.id, item.maxPerDay, today)) {
      attempts.push({
        invoiceId: invoice.id,
        invoiceNumber: invoice.number,
        status: "skipped",
        outcome: "already reserved by another tick",
        sid: "",
      });
      continue;
    }
    // A tick runs without a browser request; requestPhoneCall needs a
    // Request only to derive the public base URL for Twilio's webhooks,
    // which comes from NEXT_PUBLIC_APP_URL on the deployed host.
    const req = new Request("http://localhost/api/calls/auto/tick", { method: "POST" });
    if (!twilioConfigured()) {
      // No provider, no dial — but the attempt is real and logged:
      // the live view shows it failed, with the reason, and the
      // once-per-day rule counts it, so the worker does not retry it
      // on the next tick.
      recordCall(invoice.id, invoice.shop_id, "", "failed", { source: "auto", outcome: "no_provider" });
      failed++;
      attempts.push({
        invoiceId: invoice.id,
        invoiceNumber: invoice.number,
        status: "failed",
        outcome: "no_provider",
        sid: "",
      });
      continue;
    }
    try {
      const result = await dialFn(invoice.id, req);
      if (result.status === 200) {
        placed++;
        attempts.push({
          invoiceId: invoice.id,
          invoiceNumber: invoice.number,
          status: String(result.body.status ?? "queued"),
          outcome: "",
          sid: String(result.body.sid ?? ""),
        });
      } else {
        // The dial was refused after the pre-checks (hours changed
        // mid-tick, number unusable, Twilio error) — log it as a
        // failed attempt with the real error, never as placed.
        const outcome = result.status === 503 ? "no_provider" : "failed";
        recordCall(invoice.id, invoice.shop_id, "", "failed", { source: "auto", outcome });
        failed++;
        attempts.push({
          invoiceId: invoice.id,
          invoiceNumber: invoice.number,
          status: "failed",
          outcome,
          sid: "",
        });
      }
    } catch {
      recordCall(invoice.id, invoice.shop_id, "", "failed", { source: "auto", outcome: "failed" });
      failed++;
      attempts.push({
        invoiceId: invoice.id,
        invoiceNumber: invoice.number,
        status: "failed",
        outcome: "failed",
        sid: "",
      });
    }
  }
  return { ran: true, attempted, placed, failed, attempts };
}

/** The secret the external ping (and only the external ping) knows:
 *  AUTO_CALL_TICK_SECRET. When it is unset, token auth is unavailable
 *  and the tick answers 503 — fail closed, never open. */
export function tickSecret(): string | null {
  const s = (process.env.AUTO_CALL_TICK_SECRET ?? "").trim();
  return s || null;
}

export function tickTokenValid(req: Request): boolean {
  const secret = tickSecret();
  if (!secret) return false;
  const url = new URL(req.url);
  const token = url.searchParams.get("token") ?? req.headers.get("x-auto-call-secret") ?? "";
  return token.length > 0 && token === secret;
}

// Re-exported for the routes: whether a provider is configured at all,
// so the live view can say so honestly instead of guessing.
export { twilioConfigured, twilioConfig };
