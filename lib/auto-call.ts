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
  getPool,
  listDistributors,
  listInvoices,
  listShops,
  listPromises,
  getAutoCallSettings,
  recordCall,
  reserveAutoCallSlot,
  type AutoCallSettings,
  type InvoiceRow,
  type ShopRow,
} from "./db.ts";
import { canPhoneCall } from "./call.ts";
import { twilioConfigured, twilioConfig } from "./twilio.ts";
import { requestPhoneCall } from "./phone.ts";
import { callingGate, callLimitGate } from "./workspace.ts";
import { evaluateCollectionPolicy } from "./intelligence-db.ts";

export type { AutoCallSettings };
export { DEFAULT_AUTO_CALL_SETTINGS } from "./db.ts";

/** Dhaka calendar date (YYYY-MM-DD) for a moment. created_at is UTC
 *  (Postgres now(), UTC), so "today" for the once-per-day rule is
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
export async function withinAutoCallWindow(now: Date = new Date(), settings?: AutoCallSettings): Promise<boolean> {
  const s = settings ?? (await getAutoCallSettings());
  const hhmm = dhakaTime(now);
  if (s.windowStart <= s.windowEnd) return hhmm >= s.windowStart && hhmm < s.windowEnd;
  return hhmm >= s.windowStart || hhmm < s.windowEnd;
}

/** An active, unexpired promise covering this invoice: LOCKED with a
 *  promised date of today or later. KEPT/BROKEN promises and promises
 *  whose date has passed do not block — the retailer already broke
 *  their word, or kept it. */
export async function hasActivePromise(invoiceId: number, todayISO?: string): Promise<boolean> {
  const today = todayISO ?? dhakaDate();
  const promises = await listPromises();
  return promises.some(
    (p) => p.invoice_id === invoiceId && p.status === "LOCKED" && p.promised_date >= today
  );
}

/** Auto-calls already placed for this invoice on this Dhaka date —
 *  the once-per-day rule counts attempts, not successes, so a failed
 *  dial does not get retried until tomorrow either. created_at is UTC,
 *  so the date is shifted into Dhaka inside Postgres (AT TIME ZONE 'Asia/Dhaka'). */
export async function autoCallsToday(invoiceId: number, todayISO?: string): Promise<number> {
  const today = todayISO ?? dhakaDate();
  const res = await getPool().query(
    "SELECT COUNT(*) AS n FROM calls WHERE invoice_id = $1 AND source = 'auto' AND (created_at AT TIME ZONE 'Asia/Dhaka')::date = $2",
    [invoiceId, today]
  );
  return Number(res.rows[0]?.n ?? 0);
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
export async function selectAutoCallCandidates(
  now: Date = new Date(),
  settings?: AutoCallSettings,
  distributorId?: number
): Promise<AutoCallSelection> {
  const s = settings ?? (await getAutoCallSettings(distributorId));
  const today = dhakaDate(now);
  const due: AutoCallCandidate[] = [];
  const skipped: AutoCallSkip[] = [];
  const invoices = await listInvoices(distributorId);
  const shops = await listShops();
  for (const invoice of invoices) {
    const shop = shops.find((sh) => sh.id === invoice.shop_id);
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
    const gate = await canPhoneCall(invoice.id);
    if (!gate.ok) {
      skipped.push({ invoice, shop, reason: gate.error });
      continue;
    }
    // Central collection policy, read-only here: selection/preview
    // records nothing; the real dial re-evaluates and records.
    if (shop) {
      const policy = await evaluateCollectionPolicy({
        distributorId: shop.distributor_id, shopId: shop.id, invoiceId: invoice.id,
        actor: "auto", channel: "auto_call", now, record: false,
      });
      if (!policy.allowed) {
        skipped.push({ invoice, shop, reason: `Policy: ${policy.reason.replace(/\.+$/, "")}. Try again: ${policy.reconsider.replace(/\.+$/, "")}.` });
        continue;
      }
    }
    if (await hasActivePromise(invoice.id, today)) {
      skipped.push({ invoice, shop, reason: "active promise — retailer already agreed a date" });
      continue;
    }
    if ((await autoCallsToday(invoice.id, today)) >= s.maxPerDay) {
      skipped.push({ invoice, shop, reason: `already called ${s.maxPerDay} time${s.maxPerDay === 1 ? "" : "s"} today` });
      continue;
    }
    due.push({ invoice, shop, daysOverdue });
  }
  // Most overdue first — the queue the worker drains in order.
  due.sort((a, b) => b.daysOverdue - a.daysOverdue);
  return { due, skipped };
}

export interface AutoCallDryRun {
  ran: boolean;
  reason?: string;
  due: AutoCallCandidate[];
  skipped: AutoCallSkip[];
}

/** The shared gating + selection for a tick, used by BOTH the real
 *  tick and the dry-run preview (Batch 2, v0.13.0, audit J-P0-04) so
 *  the two can never drift apart: each distributor runs on its own
 *  settings (enabled, window, days-overdue, max-per-day); a staff
 *  tick runs only that distributor, the server worker runs every
 *  distributor in turn. Returns the due list with each item's
 *  maxPerDay, the skipped list with reasons, and whether any
 *  distributor would actually run. */
async function collectTickSelection(
  now: Date,
  distributorId?: number
): Promise<{ ran: boolean; reason?: string; due: (AutoCallCandidate & { maxPerDay: number })[]; skipped: AutoCallSkip[] }> {
  const distributorIds =
    distributorId === undefined
      ? (await listDistributors()).map((d) => d.id)
      : [distributorId];
  const due: (AutoCallCandidate & { maxPerDay: number })[] = [];
  const skipped: AutoCallSkip[] = [];
  let ran = false;
  let firstReason: string | undefined;
  for (const id of distributorIds) {
    // v0.21.0, approval gate: a trial (unapproved) or suspended
    // workspace is skipped whole — no candidates selected, no daily
    // slots reserved, and the skip reason says why. requestPhoneCall
    // re-checks the same gate before dialling (defence in depth).
    const workspace = await callingGate(id);
    if (!workspace.ok) {
      firstReason ??= workspace.error;
      continue;
    }
    const callLimit = await callLimitGate(id);
    if (!callLimit.ok) {
      firstReason ??= callLimit.error;
      continue;
    }
    const settings = await getAutoCallSettings(id);
    if (!settings.enabled) {
      firstReason ??= "auto-call is disabled";
      continue;
    }
    if (!(await withinAutoCallWindow(now, settings))) {
      firstReason ??= `outside the auto-call window (${settings.windowStart}–${settings.windowEnd} Asia/Dhaka)`;
      continue;
    }
    ran = true;
    const sel = await selectAutoCallCandidates(now, settings, id);
    due.push(...sel.due.map((d) => ({ ...d, maxPerDay: settings.maxPerDay })));
    skipped.push(...sel.skipped);
  }
  return {
    ran,
    reason: ran ? undefined : (firstReason ?? "auto-call is disabled"),
    due,
    skipped,
  };
}

/** The dry-run preview (Batch 2, v0.13.0, audit J-P0-04): exactly
 *  what a tick would dial right now, and why the rest are skipped —
 *  with the same enabled/window gating as a real tick, and recording
 *  nothing: no reservations, no call rows, no dials. The live view's
 *  queue (GET /api/calls/auto/recent) shows the same selection but
 *  not the gating, so a disabled or out-of-window tick still looks
 *  diallable there; this is the honest preview. */
export async function previewAutoCallTick(now: Date = new Date(), distributorId?: number): Promise<AutoCallDryRun> {
  const sel = await collectTickSelection(now, distributorId);
  if (!sel.ran) return { ran: false, reason: sel.reason, due: [], skipped: [] };
  return {
    ran: true,
    due: sel.due.map(({ invoice, shop, daysOverdue }) => ({ invoice, shop, daysOverdue })),
    skipped: sel.skipped,
  };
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
 *  a stub. When Twilio is not configured the SERVER WORKER's attempt
 *  is still logged — status 'failed', outcome 'no_provider' — so the
 *  dashboard shows the call queued and failing with its real reason
 *  instead of pretending it happened. A STAFF-triggered tick with no
 *  provider is different (Batch 2, v0.13.0, audit J-P0-04): it dials
 *  nothing and records nothing, so the daily slot stays free — a
 *  missing provider is a configuration state, not an attempt. A dial
 *  that throws (Twilio 502) is logged the same way with outcome
 *  'failed'. Returns the counts the tick endpoint reports.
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
  // The selection (enabled + window gating, due list, skip reasons)
  // is shared with the dry-run preview — see collectTickSelection —
  // so a preview and a real tick can never disagree about what would
  // be dialled.
  const attempts: AutoCallTickResult["attempts"] = [];
  let placed = 0;
  let failed = 0;
  const dialFn = dial ?? (async (invoiceId: number, req: Request) => await requestPhoneCall(invoiceId, req, undefined, "auto", undefined, { now, actor: "auto" }));
  const sel = await collectTickSelection(now, distributorId);
  if (!sel.ran) {
    return { ran: false, reason: sel.reason ?? "auto-call is disabled", attempted: 0, placed: 0, failed: 0, attempts: [] };
  }
  const allDue = sel.due;
  const attempted = allDue.length;
  if (distributorId !== undefined && !twilioConfigured()) {
    // Batch 2, v0.13.0, audit J-P0-04: a staff-triggered tick with
    // no provider must not consume the daily slot. A missing provider
    // is a configuration state, not an attempt — so nothing is
    // reserved and no failed call row is recorded, and the day stays
    // free for a real tick once a provider is configured. The
    // server-worker path (no distributor id) is unchanged: its
    // attempts still count, so the live view shows them failing with
    // the real reason instead of pretending they happened.
    return {
      ran: false,
      reason: "no provider configured — nothing was dialled and no daily slot was used",
      attempted: 0,
      placed: 0,
      failed: 0,
      attempts: [],
    };
  }
  const today = dhakaDate(now);
  for (const item of allDue) {
    const { invoice } = item;
    // v0.11.18, review P1: reserve the day's slot BEFORE contacting
    // Twilio. Without this, two ticks overlapping in time both pass
    // the daily-limit check (no call recorded yet) and both dial.
    if (!(await reserveAutoCallSlot(invoice.id, item.maxPerDay, today))) {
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
      await recordCall(invoice.id, invoice.shop_id, "", "failed", { source: "auto", outcome: "no_provider" });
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
      } else if (result.status === 409) {
        // v0.13.0, Batch 2 (audit J-P1-03): the invoice is already
        // being called — a manual tap (or another tick's dial) holds
        // the in-progress lease. That is not a failure: no call was
        // placed, so no failed call row is recorded and the failed
        // count stays untouched. The slot this tick reserved stays
        // spent for the day — the retailer was already reached today
        // by the call in progress — and a later tick retries
        // tomorrow. The lease itself releases when that call ends.
        attempts.push({
          invoiceId: invoice.id,
          invoiceNumber: invoice.number,
          status: "skipped",
          outcome: "already being called",
          sid: "",
        });
      } else {
        // The dial was refused after the pre-checks (hours changed
        // mid-tick, number unusable, Twilio error) — log it as a
        // failed attempt with the real error, never as placed.
        const outcome = result.status === 503 ? "no_provider" : "failed";
        await recordCall(invoice.id, invoice.shop_id, "", "failed", { source: "auto", outcome });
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
      await recordCall(invoice.id, invoice.shop_id, "", "failed", { source: "auto", outcome: "failed" });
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
