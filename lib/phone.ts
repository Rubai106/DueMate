// The phone-call operations, as plain functions over a Request — no
// Next.js imports, so they are unit-testable under plain node. The API
// routes in app/api/call/ are thin wrappers around these.
import { canPhoneCall, withinCallHours, callHours } from "./call.ts";
import { recordCall, getCallBySid, updateCallStatus, setCallOutcome, listInvoices } from "./db.ts";
import { twilioConfig, toE164BD, placeCall, appBaseUrl, mediaStreamUrl } from "./twilio.ts";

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
  distributorId?: number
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
  if (distributorId !== undefined && !listInvoices(distributorId).some((i) => i.id === invoiceId)) {
    return { status: 404, body: { error: "invoice not found" } };
  }

  const gate = canPhoneCall(invoiceId);
  if (!gate.ok) return { status: gate.status, body: { error: gate.error } };
  const { invoice, shop } = gate;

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
  try {
    const { sid, status } = await placeCall(cfg, to, twimlUrl, statusUrl);
    const callId = recordCall(invoiceId, invoice.shop_id, sid, status, { source: source ?? "manual" });
    return {
      status: 200,
      body: { callId, sid, status, to, invoice: invoice.number, ...(mediaMode ? { mode: "media-stream" } : {}) },
    };
  } catch (err) {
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
export function applyCallStatusUpdate(params: {
  CallSid?: string;
  CallStatus?: string;
  CallDuration?: string;
}): boolean {
  const sid = params.CallSid ?? "";
  const status = params.CallStatus ?? "";
  const duration = Number(params.CallDuration ?? "");
  if (!sid || !status) return false;
  const call = getCallBySid(sid);
  if (!call) return false;
  updateCallStatus(sid, status, Number.isFinite(duration) ? duration : undefined);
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
    if (outcome) setCallOutcome(call.id, outcome);
  }
  return true;
}
