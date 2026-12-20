// bKash Tokenized Checkout (sandbox by default) — plain fetch, no SDK.
// Docs: developer.bka.sh. Flow: grantToken → create → (retailer pays at
// bkashURL) → callback → execute → query. Nothing is settled on the
// callback/execute alone: the route only settles after queryPayment
// reports transactionStatus === 'Completed' for the exact amount.
// Live credentials come only from the environment. In sandbox mode
// with no env credentials, bKash's published public sandbox test set
// (sandboxTokenizedUser02) is used so demos work out of the box; it
// can only ever reach the sandbox endpoint. BKASH_SANDBOX=false flips
// the base URL to the live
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

// bKash's published public sandbox test credentials — not secrets,
// useless against the live endpoint, sandbox mode only.
const PUBLIC_SANDBOX_CREDS = {
  username: "sandboxTokenizedUser02",
  password: "sandboxTokenizedUser02@12345",
  appKey: "4f6o0cjiki2rfm34kfdadl1eqq",
  appSecret: "2is7hdktrekvrbljjh44ll3d9l1dtjo4pasmjvs5vl5qr3fug4b",
};

function bkashCreds() {
  const env = {
    username: process.env.BKASH_USERNAME ?? "",
    password: process.env.BKASH_PASSWORD ?? "",
    appKey: process.env.BKASH_APP_KEY ?? "",
    appSecret: process.env.BKASH_APP_SECRET ?? "",
  };
  if (env.username && env.password && env.appKey && env.appSecret) return env;
  return bkashSandbox() ? PUBLIC_SANDBOX_CREDS : env;
}

/** True when usable credentials exist: env set, or sandbox defaults. */
export function bkashConfigured(): boolean {
  const c = bkashCreds();
  return Boolean(c.username && c.password && c.appKey && c.appSecret);
}

function basicAuth(): string {
  return (
    "Basic " +
    Buffer.from(`${bkashCreds().username}:${bkashCreds().password}`).toString("base64")
  );
}

interface BkashErrorBody {
  errorCode?: string | number;
  errorMessage?: string;
  statusCode?: string | number;
  statusMessage?: string;
  message?: string;
}

/** A bKash API failure carrying bKash's own code when it sent one.
 *  bKash reports most business errors with HTTP 200 and a non-"0000"
 *  statusCode/errorCode in the body (e.g. 2033 "Transaction not
 *  found" from a payment-status query that raced the execute) — the
 *  code is what lets verification tell "not visible yet, ask again"
 *  apart from a definitive answer. The message stays short and safe:
 *  response bodies are never echoed whole (tokens live there). */
export class BkashApiError extends Error {
  readonly code?: string;
  readonly httpStatus?: number;
  constructor(message: string, code?: string, httpStatus?: number) {
    super(message);
    this.name = "BkashApiError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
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
      // Bounded: a hung bKash endpoint must not hang a manual
      // re-check (or the callback) indefinitely — 10s per call,
      // surfaced as the same retryable "could not reach" error.
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new BkashApiError("Could not reach bKash — check the network and try again.");
  }
  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    data = {};
  }
  const b = data as BkashErrorBody;
  const rawCode = b.errorCode ?? b.statusCode;
  const code = rawCode === undefined || rawCode === null || rawCode === "" ? undefined : String(rawCode);
  // bKash business errors usually arrive as HTTP 200 with a non-"0000"
  // statusCode/errorCode and no transactionStatus. Returning that body
  // as if it were an answer is how a 2033 "Transaction not found" —
  // the status query racing the execute's completion — used to read
  // as "no usable status" and terminally fail a payment that had in
  // fact Completed. A coded failure is an error, whatever the HTTP
  // status says; callers decide if it is retryable.
  if (!res.ok || (code !== undefined && code !== "0000")) {
    const msg = b.errorMessage ?? b.statusMessage ?? b.message;
    // A short, safe message: never echo the raw body (tokens live there).
    throw new BkashApiError(
      msg && typeof msg === "string" && msg.length <= 200
        ? `bKash request failed${code ? ` (${code})` : ""}: ${msg}`
        : `bKash request failed${code ? ` (${code})` : ` (HTTP ${res.status})`}.`,
      code,
      res.status
    );
  }
  return data;
}

/** Grant a token. Returns the id_token the other calls need. */
export async function grantToken(): Promise<string> {
  const data = await bkashPost(
    "/tokenized/checkout/token/grant",
    {
      app_key: bkashCreds().appKey,
      app_secret: bkashCreds().appSecret,
    },
    { Authorization: basicAuth(), username: bkashCreds().username, password: bkashCreds().password }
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
    { Authorization: idToken, "X-APP-Key": bkashCreds().appKey }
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
    { Authorization: idToken, "X-APP-Key": bkashCreds().appKey }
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
    { Authorization: idToken, "X-APP-Key": bkashCreds().appKey }
  );
}
