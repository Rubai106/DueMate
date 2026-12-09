import { applyCallStatusUpdate } from "@/lib/phone";
import { validateTwilioSignature } from "@/lib/twilio";

export const runtime = "nodejs";

// Twilio's status callback: Twilio POSTs form-encoded CallSid,
// CallStatus and CallDuration when a call changes state. This route only
// writes the call log (see lib/phone.ts) — it never settles, promises, or
// changes an invoice.
export async function POST(req: Request) {
  const form = await req.formData().catch(() => null);
  const params: Record<string, string> = {};
  form?.forEach((v, k) => {
    if (typeof v === "string") params[k] = v;
  });
  const signature = req.headers.get("x-twilio-signature");
  if (!validateTwilioSignature(req.url, params, signature)) {
    return new Response("Forbidden", { status: 403 });
  }
  await applyCallStatusUpdate(params);
  return new Response("ok");
}
