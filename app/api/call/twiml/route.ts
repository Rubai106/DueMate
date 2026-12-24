import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import {
  runCallTurn,
  greetingFallback,
  isStopRequest,
  lockAgreedPromise,
  canPhoneCall,
  type CallTurn,
} from "@/lib/call";
import {
  getCallBySid,
  appendCallTurn,
  getCallHistory,
  setCallOutcome,
  setPermission,
  openDispute,
  createEscalation,
  updateCallStatus,
  bumpCallNoInput,
} from "@/lib/db";
import { synthesizeSpeechFile } from "@/lib/tts-audio";
import { listShops } from "@/lib/db";
import { scrubProviderIdentifiers } from "@/lib/intelligence";
import { reserveAiUsage, finalizeAiUsage } from "@/lib/workspace";
import {
  buildGreetingTwiml,
  buildTurnTwiml,
  buildClosingTwiml,
  validateTwilioSignature,
  appBaseUrl,
  escapeXml,
} from "@/lib/twilio";

export const runtime = "nodejs";

const MAX_TURNS = 8;
const GOODBYE_NO_ANSWER = "শুনতে পেলাম না। পরে আবার চেষ্টা করব। ধন্যবাদ।";
const GOODBYE_OPT_OUT = "দুঃখিত, আর ফোন করব না। ধন্যবাদ।";
const GOODBYE_AI_DOWN = "দুঃখিত, লাইনটি এখন কাজ করছে না। পরে আবার চেষ্টা করব। ধন্যবাদ।";
const PROMISE_BLOCKED =
  "ধন্যবাদ। আপনার প্রস্তাবটি একজন মানুষকে জানাচ্ছি, তিনি শীঘ্রই আপনাকে ফোন করবেন।";

// The webhook Twilio fetches when the retailer answers, and after every
// Gather. Twilio POSTs form-encoded data (CallSid, CallStatus,
// SpeechResult). The conversation is stateless across requests: turns
// live in the calls row, and every turn reuses the same brain as the
// browser demo (lib/call.ts) — the distributor's rules, the marker
// parsing, the gates. A promise the retailer agrees is locked here, on
// the server, under the same Promise Lock rules; a dispute is opened in
// the retailer's own words; "stop calling" flips the permission off.
// This route never settles an invoice or records a payment.
export async function POST(req: Request) {
  const base = appBaseUrl(req);
  const form = await req.formData().catch(() => null);
  const params: Record<string, string> = {};
  form?.forEach((v, k) => {
    if (typeof v === "string") params[k] = v;
  });
  const signature = req.headers.get("x-twilio-signature");
  if (!validateTwilioSignature(req.url, params, signature)) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  const invoiceId = positiveInt(new URL(req.url).searchParams.get("invoiceId")) ?? 0;
  const callSid = params.CallSid ?? "";
  const callStatus = params.CallStatus ?? "";
  const speech = (params.SpeechResult ?? "").trim();

  const xml = (body: string) =>
    new NextResponse(body, { headers: { "Content-Type": "text/xml" } });

  // Find the call row: ONLY by the CallSid Twilio POSTs, and only when
  // that call belongs to the invoice in the request (v0.11.0, Phase 2
  // item 2b). There is deliberately NO fallback to "the latest live
  // call for this invoice": a request with no CallSid, or with a
  // CallSid from a different invoice, must not continue any
  // conversation or lock anything — it gets the polite Hangup, never a
  // stack trace and never another call's turns.
  const call = callSid ? await getCallBySid(callSid) : null;
  if (!call || call.invoice_id !== invoiceId) {
    return xml(
      `<?xml version="1.0" encoding="UTF-8"?><Response><Say language="bn-BD">দুঃখিত, সমস্যা হয়েছে।</Say><Hangup/></Response>`
    );
  }
  if (callStatus) await updateCallStatus(call.twilio_sid, callStatus);

  const actionUrl = `${base}/api/call/twiml?invoiceId=${invoiceId}`;
  const audioUrlFor = async (rawText: string): Promise<string | null> => {
    // AI privacy + cap (v0.23.4): phone TTS gets the same
    // exact-identity scrub and atomic usage reservation as the
    // browser TTS route. The shop's distributor scopes both; a
    // refused reservation falls back to Twilio <Say> (null), never
    // to an uncounted synthesis.
    let text = rawText;
    let reservationId: number | null = null;
    try {
      const shops = await listShops();
      const shop = shops.find((sh) => sh.id === call.shop_id);
      if (shop) {
        text = scrubProviderIdentifiers(text, { shopName: shop.name, phone: shop.phone });
        const reservation = await reserveAiUsage(shop.distributor_id, {
          provider: "gtts", model: "gtts", feature: "phone_call", requestType: "tts",
        });
        if (!reservation.ok) return null;
        reservationId = reservation.reservationId;
      }
      text = scrubProviderIdentifiers(text);
      const id = await synthesizeSpeechFile(text);
      if (reservationId !== null) { try { await finalizeAiUsage(reservationId, { success: true }); } catch {} }
      return `${base}/api/call/audio?id=${id}`;
    } catch {
      if (reservationId !== null) { try { await finalizeAiUsage(reservationId, { success: false }); } catch {} }
      return null;
    }
  };

  const history = await getCallHistory(call.id) as CallTurn[];

  // ---- A Gather result: the retailer spoke. ----
  if (speech) {
    await appendCallTurn(call.id, "user", speech);

    if (isStopRequest(speech)) {
      // The retailer themself asked to stop: record that provenance —
      // the grant was revoked by the retailer, not by staff.
      await setPermission(call.shop_id, false, { capturedBy: "retailer" });
      await setCallOutcome(call.id, "opted_out");
      const audio = await audioUrlFor(GOODBYE_OPT_OUT);
      return xml(buildClosingTwiml(audio, GOODBYE_OPT_OUT));
    }

    const turn = await runCallTurn(invoiceId, [...history, { role: "user" as const, content: speech }]);
    if (!turn.ok) {
      await setCallOutcome(call.id, "failed");
      const audio = await audioUrlFor(GOODBYE_AI_DOWN);
      return xml(buildClosingTwiml(audio, GOODBYE_AI_DOWN));
    }
    await appendCallTurn(call.id, "assistant", turn.reply);

    if (turn.action.type === "PROMISE") {
      // v0.11.16, tenant isolation follow-up (CORE handoff): pass the
      // full transcript — history plus this turn's user speech and the
      // assistant's reply — so the repeat-back gate inside
      // lockAgreedPromise has the retailer's confirmation to check
      // against. Without it the gate can never see a confirmation.
      const lock = await lockAgreedPromise(invoiceId, turn.action.date, turn.action.amount, [
        ...history,
        { role: "user" as const, content: speech },
        { role: "assistant" as const, content: turn.reply },
      ]);
      if (lock.ok) {
        await setCallOutcome(call.id, "promise_locked");
        const audio = await audioUrlFor(turn.reply);
        return xml(buildClosingTwiml(audio, turn.reply));
      }
      // The model agreed, but the lock rules say no — never confirm a
      // promise that was not locked. Hand it to a person instead.
      await setCallOutcome(call.id, "promise_blocked");
      await createEscalation(
        invoiceId,
        `Phone call: retailer agreed ${turn.action.date} but the promise could not be locked — ${lock.error}`
      );
      const audio = await audioUrlFor(PROMISE_BLOCKED);
      return xml(buildClosingTwiml(audio, PROMISE_BLOCKED));
    }

    if (turn.action.type === "DISPUTE") {
      const detail = turn.action.detail?.trim() || speech;
      await openDispute(invoiceId, `Retailer on phone call: "${detail}"`, "OTHER");
      await setCallOutcome(call.id, "dispute");
      const audio = await audioUrlFor(turn.reply);
      return xml(buildClosingTwiml(audio, turn.reply));
    }

    // No agreement, no dispute — keep talking, up to MAX_TURNS turns.
    const userTurns = [...history, { role: "user" as const, content: speech }].filter(
      (t) => t.role === "user"
    ).length;
    const audio = await audioUrlFor(turn.reply);
    if (userTurns >= MAX_TURNS) {
      await setCallOutcome(call.id, "completed");
      return xml(buildClosingTwiml(audio, turn.reply));
    }
    return xml(buildTurnTwiml(audio, turn.reply, actionUrl));
  }

  // ---- No speech: first hit (greeting) or a Gather timeout. ----
  if (history.length === 0) {
    const turn = await runCallTurn(invoiceId, []);
    const gate = await canPhoneCall(invoiceId);
    const greeting = turn.ok ? turn.reply : gate.ok ? await greetingFallback(gate.invoice, gate.shop) : null;
    if (!greeting) {
      return xml(
        `<?xml version="1.0" encoding="UTF-8"?><Response><Say language="bn-BD">${escapeXml(GOODBYE_AI_DOWN)}</Say><Hangup/></Response>`
      );
    }
    if (turn.ok) await appendCallTurn(call.id, "assistant", turn.reply);
    const audio = await audioUrlFor(greeting);
    return xml(buildGreetingTwiml(audio, greeting, actionUrl));
  }

  // Gather timed out with no speech. One retry, then give up politely.
  const noInput = await bumpCallNoInput(call.id);
  if (noInput >= 2) {
    await setCallOutcome(call.id, "no_answer");
    const audio = await audioUrlFor(GOODBYE_NO_ANSWER);
    return xml(buildClosingTwiml(audio, GOODBYE_NO_ANSWER));
  }
  const lastAssistant = [...history].reverse().find((t) => t.role === "assistant");
  const replay = lastAssistant?.content ?? GOODBYE_NO_ANSWER;
  const audio = await audioUrlFor(replay);
  return xml(buildTurnTwiml(audio, replay, actionUrl));
}
