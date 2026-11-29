// The phone-call operations, as plain functions over a Request — no
// Next.js imports, so they are unit-testable under plain node. The API
// routes in app/api/call/ are thin wrappers around these.
import { canPhoneCall, withinCallHours, callHours } from "./call.ts";
import { recordCall, getCallBySid, updateCallStatus, setCallOutcome } from "./db.ts";
import { twilioConfig, toE164BD, placeCall, appBaseUrl } from "./twilio.ts";

export interface PhoneCallResult {
  status: number;
  body: Record<string, unknown>;
}

/** Place a real phone call to a shop about an invoice. Gates run in
 *  order and Twilio is only ever reached after all of them pass:
 *  (1) the invoice must be OPEN with no dispute and the shop must allow
 *  calls — a blocked shop gets 403 before any Twilio call is made,
 *  (2) inside call hours, (3) Twilio credentials configured (otherwise
 *  a clean 503, never a crash and never a pretend call). */
export async function requestPhoneCall(invoiceId: number, req: Request): Promise<PhoneCallResult> {
  if (!invoiceId) return { status: 400, body: { error: "invoiceId is required" } };

  const gate = canPhoneCall(invoiceId);
  if (!gate.ok) return { status: gate.status, body: { error: gate.error } };
  const { invoice, shop } = gate;

  if (!withinCallHours()) {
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
  const twimlUrl = `${base}/api/call/twiml?invoiceId=${invoiceId}`;
  const statusUrl = `${base}/api/call/status`;
  try {
    const { sid, status } = await placeCall(cfg, to, twimlUrl, statusUrl);
    const callId = recordCall(invoiceId, invoice.shop_id, sid, status);
    return { status: 200, body: { callId, sid, status, to, invoice: invoice.number } };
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
