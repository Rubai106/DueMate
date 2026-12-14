// The phone-call operations, as plain functions over a Request — no
// Next.js imports, so they are unit-testable under plain node. The API
// routes in app/api/call/ are thin wrappers around these.
import { canPhoneCall, withinCallHours, callHours } from "./call.ts";
import { dhakaTodayISO } from "./dates.ts";
import {
  recordCall,
  getCallBySid,
  updateCallStatus,
  setCallOutcome,
  listInvoices,
  reserveManualCallLease,
  releaseManualCallLease,
  manualCallsToday,
  invoiceById,
  retailerShop,
} from "./db.ts";
import { twilioConfig, toE164BD, placeCall, appBaseUrl, mediaStreamUrl } from "./twilio.ts";
import { callingGate, callLimitGate } from "./workspace.ts";
import { evaluateCollectionPolicy, recordContactEvent, tagContactEventCall, markContactEventOutcome, markCallContactUnreached } from "./intelligence-db.ts";

export interface PhoneCallResult {
  status: number;
  body: Record<string, unknown>;
}

/** Place a real phone call to a shop about an invoice. Gates run in
 *  order and Twilio is only ever reached after all of them pass:
 *  (1) the invoice must be OPEN with no dispute and the shop must allow
 *  calls — a blocked shop gets 403 before any Twilio call is made,
 *  (2) inside call hours — MANUAL calls only (see below), (3) Twilio
 *  credentials configured (otherwise a clean 503, never a crash and
 *  never a pretend call), (4) in media-stream mode, MEDIA_STREAM_URL
 *  configured (otherwise a clean 503). `mode: "media-stream"` gives
 *  Twilio a <Stream> to the live media bridge instead of the
 *  turn-by-turn Gather loop; any other mode (or none) is the Gather
 *  loop, unchanged. `source` marks who placed the call in the log
 *  (v0.11.14: 'auto' for the calling server).
 *
 *  v0.11.18, review P2 — TWO windows, one rule each: an automatic
 *  call follows the distributor's own auto-call window (the scheduler
 *  already enforced it before dialling), so the global manual-call
 *  window must NOT re-reject it — a distributor window of 21:00–23:00
 *  used to get approved by the scheduler at 21:30 and then refused
 *  here by the 09:00–20:00 default. A MANUAL call (staff tap, or no
 *  source) still follows the global CALL_HOURS_START /
 *  CALL_HOURS_END window. The scheduler is the only gate on hours
 *  for auto calls; this function is the only gate on hours for
 *  manual calls.
 *
 *  v0.11.16, tenant isolation (review P0): when `distributorId` is
 *  given (a staff tap), the invoice's shop must belong to that
 *  distributor — another distributor's invoice answers 404, the same
 *  as a missing one, before any gate or Twilio call. The auto-call
 *  tick passes nothing: it runs on the server secret with no staff
 *  session and dials for all distributors, by design. */
export async function requestPhoneCall(
  invoiceId: number,
  req: Request,
  mode?: string,
  source?: "manual" | "auto",
  distributorId?: number,
  opts?: { now?: Date; actor?: string }
): Promise<PhoneCallResult> {
  const mediaMode = mode === "media-stream";
  if (!invoiceId) return { status: 400, body: { error: "invoiceId is required" } };

  // v0.11.16, tenant isolation (review P0): when `distributorId` is
  // given (a staff tap), the invoice must belong to that distributor —
  // and the check runs FIRST, before the call gate, so a blocked
  // cross-tenant invoice answers 404 instead of leaking its gate
  // state with a 403. The auto-call tick passes nothing: it runs on
  // the server secret with no staff session and dials for all
  // distributors, by design.
  if (distributorId !== undefined && !(await listInvoices(distributorId)).some((i) => i.id === invoiceId)) {
    return { status: 404, body: { error: "invoice not found" } };
  }

  const gate = await canPhoneCall(invoiceId);
  if (!gate.ok) {
    // Blocked attempts are recorded too (best-effort: the refusal
    // itself never depends on the audit write succeeding).
    try {
      const inv = await invoiceById(invoiceId);
      if (inv) {
        const shopRow = await retailerShop(inv.shop_id);
        if (shopRow) await recordContactEvent(shopRow.distributor_id, inv.shop_id, invoiceId,
          source === "auto" ? "auto_call" : "phone_call", opts?.actor ?? source ?? "manual", "blocked", gate.error);
      }
    } catch { /* audit best-effort */ }
    return { status: gate.status, body: { error: gate.error } };
  }
  const { invoice, shop } = gate;

  // v0.21.0, approval gate: a trial (unapproved) or suspended
  // workspace cannot place AI calls — manual tap and auto tick
  // alike, since both come through here. Approved workspaces
  // (including every pre-existing distributor) pass untouched.
  const workspaceDistributorId = shop?.distributor_id ?? distributorId;
  if (workspaceDistributorId !== undefined) {
    const workspace = await callingGate(workspaceDistributorId);
    if (!workspace.ok) return { status: workspace.status, body: { error: workspace.error } };
    const callLimit = await callLimitGate(workspaceDistributorId);
    if (!callLimit.ok) return { status: callLimit.status, body: { error: callLimit.error } };
  }

  if (source !== "auto" && !withinCallHours()) {
    const { start, end } = callHours();
    return { status: 409, body: { error: `Outside call hours — calls run ${start}–${end} Asia/Dhaka.` } };
  }

  const cfg = twilioConfig();
  if (!cfg) {
    return {
      status: 503,
      body: { error: "Phone calls are not configured — set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_PHONE_NUMBER." },
    };
  }

  const to = shop ? toE164BD(shop.phone) : null;
  if (!to) {
    return { status: 400, body: { error: "This shop has no usable phone number." } };
  }

  const base = appBaseUrl(req);
  let twimlUrl: string;
  if (mediaMode) {
    // The bridge URL is checked after the Twilio gate, so the Twilio
    // 503 still comes first when both are missing — same gate order in
    // both modes. No Twilio call is placed until this passes either.
    if (!mediaStreamUrl()) {
      return {
        status: 503,
        body: { error: "Live media streaming is not configured — set MEDIA_STREAM_URL to the WebSocket URL of the media bridge (see DEPLOY.md)." },
      };
    }
    twimlUrl = `${base}/api/call/media-twiml?invoiceId=${invoiceId}`;
  } else {
    twimlUrl = `${base}/api/call/twiml?invoiceId=${invoiceId}`;
  }
  const statusUrl = `${base}/api/call/status`;
  // v0.13.0, Batch 2 (audit J-P1-08): the manual per-shop/day cap.
  // One placed manual call per shop per Dhaka day — a second tap the
  // same day is refused WITH the count, so it is a visible decision,
  // not an accident. Auto calls skip this: they have their own
  // once-per-day rule per invoice. The cap counts only calls that
  // reached the retailer (manualCallsToday ignores failed and
  // no-answer rows), so a failed dial never blocks a retry. Checked
  // BEFORE the lease, so a capped attempt holds no lease.
  if (source !== "auto") {
    const called = await manualCallsToday(invoice.shop_id, dhakaTodayISO());
    if (called >= 1) {
      return {
        status: 409,
        body: {
          error: `This shop has already had ${called} manual call today — a second call needs a person to decide, not a tap.`,
          manualCallsToday: called,
        },
      };
    }
  }
  // v0.13.0, Batch 2 (audit J-P1-03): the atomic per-invoice lease.
  // Taken AFTER every gate above (a blocked shop, bad hours, a
  // missing provider or an unusable number holds no lease) and BEFORE
  // Twilio is contacted — two staff tapping the same row at the same
  // moment place exactly one call; the second gets 409 "already
  // being called", no Twilio call, no call row. The lease is held
  // for both sources: a manual tap during an auto call is refused
  // the same way, and vice versa. It is released when Twilio's
  // status callback reports a terminal outcome (see
  // applyCallStatusUpdate), when the dial itself fails below, or by
  // stale cleanup inside reserveManualCallLease.
  if (!(await reserveManualCallLease(invoiceId))) {
    return {
      status: 409,
      body: { error: "This invoice is already being called — the call is still in progress." },
    };
  }
  // Central collection policy (dispute / no-contact / human-review /
  // quiet hours / frequency / cooldown), evaluated server-side for
  // manual and auto dials alike and recorded either way. After the
  // lease (a simultaneous second tap gets the lease refusal, not a
  // policy refusal caused by the first tap) and after configuration
  // checks (a missing provider never consumes a contact attempt).
  // A policy block releases the lease it just took.
  const policyDistributorId = shop?.distributor_id ?? workspaceDistributorId;
  if (!policyDistributorId) {
    await releaseManualCallLease(invoiceId);
    return { status: 500, body: { error: "Shop workspace could not be resolved for this call." } };
  }
  const policy = await evaluateCollectionPolicy({
    distributorId: policyDistributorId,
    shopId: invoice.shop_id, invoiceId,
    actor: opts?.actor ?? source ?? "manual",
    channel: source === "auto" ? "auto_call" : "phone_call",
    now: opts?.now,
  });
  if (!policy.allowed) {
    await releaseManualCallLease(invoiceId);
    return { status: 409, body: { error: policy.reason, policy } };
  }
  let dialled = false;
  try {
    const { sid, status } = await placeCall(cfg, to, twimlUrl, statusUrl);
    dialled = true;
    if (policy.contactEventId) { try { await tagContactEventCall(policy.contactEventId, sid); } catch { /* audit best-effort */ } }
    const callId = await recordCall(invoiceId, invoice.shop_id, sid, status, { source: source ?? "manual" });
    return {
      status: 200,
      body: { callId, sid, status, to, invoice: invoice.number, policy, ...(mediaMode ? { mode: "media-stream" } : {}) },
    };
  } catch (err) {
    // Only release when the dial never happened. If placeCall
    // succeeded but recordCall failed, the call is live — the lease
    // stays until the status callback (or stale cleanup) releases
    // it, so a second tap cannot double-dial a call already in
    // progress.
    if (!dialled) {
      await releaseManualCallLease(invoiceId);
      // The dial never happened: the attempt must not consume
      // frequency/cooldown (same rule as the manual daily cap).
      if (policy.contactEventId) { try { await markContactEventOutcome(policy.contactEventId, "failed"); } catch { /* audit best-effort */ } }
    }
    return {
      status: 502,
      body: { error: err instanceof Error ? err.message : "The phone call could not be placed." },
    };
  }
}

/** Apply one Twilio status callback to the call log. Writes status /
 *  duration / outcome only — it never settles, promises, or changes an
 *  invoice. The conversation outcome set by the TwiML handler is never
 *  overwritten; only an empty outcome is filled in from the telephony
 *  state. Returns false when the SID matches no call (still a 200 —
 *  Twilio retries failed callbacks). */
export async function applyCallStatusUpdate(params: {
  CallSid?: string;
  CallStatus?: string;
  CallDuration?: string;
}): Promise<boolean> {
  const sid = params.CallSid ?? "";
  const status = params.CallStatus ?? "";
  const duration = Number(params.CallDuration ?? "");
  if (!sid || !status) return false;
  const call = await getCallBySid(sid);
  if (!call) return false;
  await updateCallStatus(sid, status, Number.isFinite(duration) ? duration : undefined);
  // v0.13.0, Batch 2 (audit J-P1-03): a terminal telephony outcome
  // releases the in-progress lease, so a later legitimate call can
  // proceed. Non-terminal statuses (queued / ringing / in-progress)
  // keep the lease — the call is still live. The outcome below is
  // filled from the same telephony state, as before.
  const terminal = ["completed", "failed", "no-answer", "busy", "canceled"].includes(status);
  if (terminal) await releaseManualCallLease(call.invoice_id);
  // A call that never reached the retailer does not consume policy
  // frequency/cooldown — the retry stays allowed, as with the cap.
  if (["failed", "no-answer", "busy", "canceled"].includes(status)) {
    try { await markCallContactUnreached(sid); } catch { /* audit best-effort */ }
  }
  if (!call.outcome) {
    const outcome =
      status === "completed"
        ? "completed"
        : status === "busy"
          ? "busy"
          : status === "no-answer"
            ? "no_answer"
            : status === "failed"
              ? "failed"
              : status === "canceled"
                ? "canceled"
                : "";
    if (outcome) await setCallOutcome(call.id, outcome);
  }
  return true;
}
