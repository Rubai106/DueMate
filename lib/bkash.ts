// bKash Tokenized Checkout (sandbox by default) — plain fetch, no SDK.
// Docs: developer.bka.sh. Flow: grantToken → create → (retailer pays at
// bkashURL) → callback → execute → query. Nothing is settled on the
// callback/execute alone: the route only settles after queryPayment
// reports transactionStatus === 'Completed' for the exact amount.
// No credential is ever hardcoded here; all four come from the
// environment. BKASH_SANDBOX=false flips the base URL to the live
// endpoint — live payments also wait for merchant onboarding + Postgres.

const SANDBOX_BASE = "https://tokenized.sandbox.bka.sh/v1.2.0-beta";
const LIVE_BASE = "https://tokenized.pay.bka.sh/v1.2.0-beta";

/** True unless BKASH_SANDBOX is exactly "false". Default: sandbox. */
export function bkashSandbox(): boolean {
  return process.env.BKASH_SANDBOX !== "false";
}

export function bkashBaseUrl(): string {
  // BKASH_BASE_URL is a test/dev override only (lets tests point at a
  // local stub); production uses the sandbox/live URLs above.
  return process.env.BKASH_BASE_URL ?? (bkashSandbox() ? SANDBOX_BASE : LIVE_BASE);
}

/** True only when all four bKash credentials are present. */
export function bkashConfigured(): boolean {
  return Boolean(
    process.env.BKASH_USERNAME &&
      process.env.BKASH_PASSWORD &&
      process.env.BKASH_APP_KEY &&
      process.env.BKASH_APP_SECRET
  );
}

function basicAuth(): string {
  return (
    "Basic " +
    Buffer.from(`${process.env.BKASH_USERNAME}:${process.env.BKASH_PASSWORD}`).toString("base64")
  );
}

interface BkashErrorBody {
  errorCode?: string;
  errorMessage?: string;
  statusMessage?: string;
  message?: string;
}

/** POST a JSON body to a bKash endpoint. On non-2xx, throw a clean Error
 *  with a human message only — response bodies are never leaked into
 *  errors or logs (they can contain tokens). */
async function bkashPost(
  path: string,
  body: Record<string, unknown>,
  headers: Record<string, string>
): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetch(`${bkashBaseUrl()}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("Could not reach bKash — check the network and try again.");
  }
  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    data = {};
  }
  if (!res.ok) {
    const b = data as BkashErrorBody;
    const msg = b.errorMessage ?? b.statusMessage ?? b.message;
    // A short, safe message: never echo the raw body (tokens live there).
    throw new Error(
      msg && typeof msg === "string" && msg.length <= 200
        ? `bKash request failed: ${msg}`
        : `bKash request failed (HTTP ${res.status}).`
    );
  }
  return data;
}

/** Grant a token. Returns the id_token the other calls need. */
export async function grantToken(): Promise<string> {
  const data = await bkashPost(
    "/tokenized/checkout/token/grant",
    {
      app_key: process.env.BKASH_APP_KEY ?? "",
      app_secret: process.env.BKASH_APP_SECRET ?? "",
    },
    { Authorization: basicAuth(), username: process.env.BKASH_USERNAME ?? "", password: process.env.BKASH_PASSWORD ?? "" }
  );
  const token = data.id_token;
  if (typeof token !== "string" || !token) {
    throw new Error("bKash did not return a token — check the bKash credentials.");
  }
  return token;
}

export interface CreatePaymentInput {
  amount: number;
  merchantInvoiceNumber: string;
  callbackURL: string;
  payerReference: string;
}

export interface CreatePaymentResult {
  paymentID: string;
  bkashURL: string;
}

/** Create a checkout session. Returns the paymentID and the bkashURL
 *  the retailer is redirected to in order to pay. */
export async function createPayment(
  idToken: string,
  input: CreatePaymentInput
): Promise<CreatePaymentResult> {
  const data = await bkashPost(
    "/tokenized/checkout/create",
    {
      mode: "0011",
      payerReference: input.payerReference,
      callbackURL: input.callbackURL,
      amount: String(input.amount),
      currency: "BDT",
      intent: "sale",
      merchantInvoiceNumber: input.merchantInvoiceNumber,
    },
    { Authorization: idToken, "X-APP-Key": process.env.BKASH_APP_KEY ?? "" }
  );
  const paymentID = data.paymentID;
  const bkashURL = data.bkashURL;
  if (typeof paymentID !== "string" || !paymentID || typeof bkashURL !== "string" || !bkashURL) {
    throw new Error("bKash did not return a payment link — try again.");
  }
  return { paymentID, bkashURL };
}

/** Execute a payment after the retailer returns from bkashURL. */
export async function executePayment(
  idToken: string,
  paymentID: string
): Promise<Record<string, unknown>> {
  return bkashPost(
    "/tokenized/checkout/execute",
    { paymentID },
    { Authorization: idToken, "X-APP-Key": process.env.BKASH_APP_KEY ?? "" }
  );
}

/** Query a payment's status. This — not the callback or the execute —
 *  is the proof a payment completed. Returns the raw status payload. */
export async function queryPayment(
  idToken: string,
  paymentID: string
): Promise<Record<string, unknown>> {
  return bkashPost(
    "/tokenized/checkout/payment/status",
    { paymentID },
    { Authorization: idToken, "X-APP-Key": process.env.BKASH_APP_KEY ?? "" }
  );
}
