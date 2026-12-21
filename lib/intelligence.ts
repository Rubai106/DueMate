// Pure, testable logic for v0.23.0: receivables trend/explanation,
// entitlements, ROI, collection policy, AI payload allowlist, export
// manifest. No DB, no invented figures: unknowns stay null/labelled.
import { createHash } from "node:crypto";

export interface SnapshotLike { business_date: string; total_outstanding: number; buckets: Record<string, number>; disputed: number; in_review: number; pending_cash: number; pending_credits: number; verified_allocated: number; }
export function trend(cur: SnapshotLike, prev: SnapshotLike | null) {
  if (!prev) return { change: null as number | null, pct: null as number | null, note: "No earlier snapshot — gaps are shown, never fabricated." };
  const change = cur.total_outstanding - prev.total_outstanding;
  return { change, pct: prev.total_outstanding ? Math.round((change / prev.total_outstanding) * 1000) / 10 : null, note: "Snapshot change is not collections; period collections come from verified allocations." };
}
export const AGEING_BUCKET_LABEL: Record<string, string> = {
  not_due: "Not due", d1_7: "1–7 days overdue", d8_15: "8–15 days overdue",
  d16_30: "16–30 days overdue", d30_plus: "30+ days overdue",
  d8_30: "8–30 days overdue", d31_60: "31–60 days overdue", d61_plus: "61+ days overdue",
};
export function ageingMovement(cur: SnapshotLike, prev: SnapshotLike | null) {
  if (!prev) return [];
  return Object.keys(cur.buckets).map(k => ({ bucket: k, change: (cur.buckets[k] ?? 0) - (prev.buckets[k] ?? 0) }));
}
export interface PeriodSources { newInvoices: number; verifiedAllocations: number; approvedCredits: number; reversals: number; writeOffs: number; }
export function explainChange(change: number, s: PeriodSources) {
  const explained = s.newInvoices - s.verifiedAllocations - s.approvedCredits + s.reversals - s.writeOffs;
  return { explained, unexplained: change - explained,
    lines: [
      ...(s.newInvoices ? [`New invoices increased outstanding by ${s.newInvoices}.`] : []),
      ...(s.verifiedAllocations ? [`Verified allocations reduced outstanding by ${s.verifiedAllocations}.`] : []),
      ...(s.approvedCredits ? [`Approved credits reduced debt by ${s.approvedCredits} (not payments).`] : []),
      ...(s.reversals ? [`Reversals restored ${s.reversals}.`] : []),
      ...(s.writeOffs ? [`Write-offs removed ${s.writeOffs} (not recovered money).`] : []),
      ...(change - explained !== 0 ? [`${change - explained} is unexplained from available records.`] : []),
    ] };
}
export function closeOut(o: { opening: number; actualClosing?: number } & PeriodSources & { pendingCash: number; unallocated: number; disputes: number }) {
  const closing = o.opening + o.newInvoices - o.verifiedAllocations - o.approvedCredits + o.reversals - o.writeOffs;
  const discrepancy = o.actualClosing === undefined ? null : o.actualClosing - closing;
  return { ...o, closing, reconciles: discrepancy === 0, discrepancy };
}
export interface Plan { max_shops: number | null; max_invoices: number | null; max_staff: number | null; max_ai_per_month: number | null; price_minor: number | null; currency?: string; grace_days: number; features: Record<string, boolean>; }
export function entitlement(plan: Plan, usage: Record<string, number>, trialEndsAt: string | null, now = new Date()) {
  const limits: [string, number | null][] = [["shops", plan.max_shops], ["invoices", plan.max_invoices], ["staff", plan.max_staff], ["ai", plan.max_ai_per_month]];
  const rows = limits.map(([k, max]) => ({ key: k, used: usage[k] ?? 0, max, state: max === null ? "unlimited" : (usage[k] ?? 0) >= max ? "reached" : (usage[k] ?? 0) >= max * 0.8 ? "warning" : "ok" }));
  const expired = trialEndsAt ? new Date(trialEndsAt) < now : false;
  const graceEnd = trialEndsAt ? new Date(new Date(trialEndsAt).getTime() + plan.grace_days * 864e5) : null;
  return { rows, priceLabel: plan.price_minor === null || plan.price_minor === undefined ? "Pricing not yet set"
      : `${(plan.currency ?? "BDT") === "BDT" ? "৳" : ""}${(plan.price_minor / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}${(plan.currency ?? "BDT") === "BDT" ? "" : ` ${plan.currency}`}/month`,
    phase: !expired ? "active" : graceEnd && now <= graceEnd ? "grace" : "expired-read-preserved",
    note: "Expiry/downgrade never deletes data; historical records and exports stay accessible." };
}
export function roi(i: { staff: number; hoursPerMonth: number; costPerHour: number; reductionPct: number; subscription: number | null; otherCost: number }) {
  // Negative (or non-finite) inputs are nonsense — staff of -2 must
  // never produce a negative labour cost. Clamp to 0 and report which
  // inputs were invalid so the page can say so plainly.
  const nonNeg = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0);
  const invalidInputs = ([
    ["staff", i.staff], ["hoursPerMonth", i.hoursPerMonth], ["costPerHour", i.costPerHour],
    ["otherCost", i.otherCost], ...(i.subscription === null ? [] : [["subscription", i.subscription]] as [string, number][]),
  ] as [string, number][]).filter(([, v]) => !Number.isFinite(v) || v < 0).map(([k]) => k);
  const staff = nonNeg(i.staff), hours = nonNeg(i.hoursPerMonth), rate = nonNeg(i.costPerHour);
  const otherCost = nonNeg(i.otherCost);
  const subscription = i.subscription === null ? null : nonNeg(i.subscription);
  const labour = staff * hours * rate;
  // A reduction outside 0–100% is clamped, and the clamp is reported
  // so the page can say so instead of silently changing the input.
  const effectiveReductionPct = Math.min(100, Math.max(0, i.reductionPct));
  const saving = Math.round(labour * effectiveReductionPct / 100);
  return { labour, potentialSaving: saving, effectiveReductionPct,
    reductionClamped: effectiveReductionPct !== i.reductionPct,
    breakEvenSubscription: Math.max(0, saving - otherCost),
    netAtSubscription: subscription === null ? null : saving - otherCost - subscription, invalidInputs,
    label: "Assumption-based scenario. Not measured savings; promises are never assumed to become collections.",
    sensitivity: [0, 10, 25, 50].map(p => ({ reductionPct: p, potentialSaving: Math.round(labour * p / 100) })) };
}
export type Intent = "cannot_pay_now" | "declines_proposal" | "human_help" | "dispute" | "no_contact" | "normal";
export function collectionPolicy(i: { intent: Intent; openDispute: boolean; historicalReview: boolean; withdrawn: boolean; humanHelp: boolean; dhakaHour: number; attempts7d: number; hoursSinceLast: number | null; maxAttempts7d?: number; cooldownHours?: number; quietStart?: number; quietEnd?: number; dhakaMinutes?: number; quietStartMinutes?: number; quietEndMinutes?: number }) {
  const max = i.maxAttempts7d ?? 3, cool = i.cooldownHours ?? 48, qs = i.quietStart ?? 20, qe = i.quietEnd ?? 9;
  if (i.withdrawn || i.intent === "no_contact") return { allowed: false, reason: "Explicit no-contact instruction — never bypassed.", reconsider: "Only if retailer re-consents", humanReview: true };
  if (i.openDispute || i.intent === "dispute") return { allowed: false, reason: "Open dispute hold.", reconsider: "After dispute resolution", humanReview: true };
  if (i.historicalReview) return { allowed: false, reason: "Historical-review hold.", reconsider: "After review decision", humanReview: true };
  if (i.humanHelp || i.intent === "human_help") return { allowed: false, reason: "Human assistance requested — route to a person, not automated follow-up.", reconsider: "Human review", humanReview: true };
  // Minute precision when supplied (e.g. a 23:59 call-hours end must
  // not block the whole 23:00 hour); hour precision otherwise.
  const qsm = i.quietStartMinutes ?? qs * 60, qem = i.quietEndMinutes ?? qe * 60;
  const nowMin = i.dhakaMinutes ?? i.dhakaHour * 60;
  const inQuiet = qsm === qem ? false : qsm > qem ? nowMin >= qsm || nowMin < qem : nowMin >= qsm && nowMin < qem;
  const fmtMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  if (inQuiet) return { allowed: false, reason: `Outside contact hours (${fmtMin(qem)}–${fmtMin(qsm)} Bangladesh time).`, reconsider: `${fmtMin(qem)} Dhaka`, humanReview: false };
  if (i.attempts7d >= max) return { allowed: false, reason: `Contact-frequency limit (${max} attempts / 7 days).`, reconsider: "When the 7-day window clears", humanReview: false };
  if (i.hoursSinceLast !== null && i.hoursSinceLast < cool) return { allowed: false, reason: `Cooldown (${cool}h between attempts).`, reconsider: `In ${Math.ceil(cool - i.hoursSinceLast)}h`, humanReview: false };
  return { allowed: true, reason: i.intent === "cannot_pay_now" ? "Temporary inability noted; normal respectful follow-up allowed within limits." : i.intent === "declines_proposal" ? "Proposal declined — not consent withdrawal; follow-up allowed within limits." : "No blocking policy condition.", reconsider: "Now", humanReview: false };
}
/** Structured-field allowlist for external AI providers: only these
 *  fields may leave, and only as structured values. aiPayload is for
 *  structured fields ONLY — it does not sanitise free text. The call
 *  negotiation's free-text turns are a separate provider payload:
 *  lib/call.ts builds them from a system prompt with no shop name or
 *  invoice number, and scrubs history turns through
 *  scrubProviderIdentifiers below before any send. Amounts and dates
 *  stay in both payloads: they are negotiation-necessary. Callers
 *  must still pass enum-like values (e.g. an intent code) — a field
 *  name being allowed does not make an arbitrary string in it safe. */
export const AI_PAYLOAD_ALLOWED_FIELDS = ["intent", "amount", "date", "language", "clarification_kind"] as const;
export const AI_PROVIDER_PAYLOAD_DESCRIPTION =
  "External AI providers receive no shop name, invoice number, or phone number. " +
  "Structured payloads carry only intent/amount/date/language/clarification_kind (aiPayload). " +
  "Call-negotiation chat carries a generic system prompt (amount due, due date, latest date, " +
  "minimum installment, distributor rules) plus history turns scrubbed by " +
  "scrubProviderIdentifiers. ASR audio is the retailer's own speech and cannot be scrubbed " +
  "before transcription; its filename is generic — the audio itself, with the " +
  "retailer's voice and anything they say, does reach the ASR provider. TTS text " +
  "is scrubbed of the workspace's exact shop names and phones plus phone/invoice-" +
  "like patterns before synthesis. Amounts and dates reach chat/TTS providers: " +
  "they are negotiation-necessary and are disclosed, not hidden.";
export function aiPayload(input: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const k of AI_PAYLOAD_ALLOWED_FIELDS) if (input[k] !== undefined) out[k] = input[k];
  return out;
}

export interface ProviderIdentifiers {
  shopName?: string | null;
  invoiceNumber?: string | null;
  phone?: string | null;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Phone-like: Bangladeshi mobile in Latin or Bangla digits, with an
// optional +880/880/0 prefix and space/dash separators, plus any
// other bare run of 10+ digits (account/phone-like). Amounts (with
// commas or under 10 digits) and ISO dates never match.
const PHONE_LIKE_RE =
  /(?<![\d০-৯])(?:\+?880|0)[\s-]?1[3-9](?:[\s-]?\d){8}(?![\d০-৯])|(?<![\d০-৯])(?:\+?৮৮০|০)[\s-]?১[৩-৯](?:[\s-]?[০-৯]){8}(?![\d০-৯])|(?<![\d০-৯])(?:\d{10,}|[০-৯]{10,})(?![\d০-৯])/g;
// Invoice-like: a known invoice prefix with a number (INV-221,
// invoice 221, chalan-9), or a letter-code-dash-number token
// (DM-1042). The exact invoice number is scrubbed separately below,
// so this pattern is only the safety net for other references.
const INVOICE_LIKE_RE =
  /\b(?:inv(?:oice)?|chalan|challan)[-\s#]*\d[\w-]*\b|\b[a-z]{2,}[-/]\d{2,}[\w-]*\b/gi;

/** Scrub identifiers out of free text before it leaves for an
 *  external AI provider (Groq chat history, TTS text). Exact known
 *  values (shop name, invoice number, phone) are replaced with
 *  generic Bangla references, then phone-like and invoice-like
 *  patterns are scrubbed as a safety net for values the caller did
 *  not supply. Amounts, dates, and the rest of the sentence survive:
 *  the negotiation still works, the identifiers do not leave.
 *  Limits, honestly: a partial shop name ("Karim" for "Karim
 *  Traders") and a name spelled differently from the ledger are not
 *  caught — only the exact ledger values and the patterns above. */
export function scrubProviderIdentifiers(text: string, identifiers: ProviderIdentifiers = {}): string {
  let out = String(text ?? "");
  const exact: [string | null | undefined, string][] = [
    [identifiers.shopName, "আপনার দোকান"],
    [identifiers.invoiceNumber, "এই চালান"],
    [identifiers.phone, "ফোন নম্বর"],
  ];
  for (const [value, replacement] of exact) {
    const v = String(value ?? "").trim();
    // A 1-character value would nuke ordinary text; ledger values
    // that short carry no identifying power on their own.
    if (v.length < 2) continue;
    out = out.replace(
      new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(v)}(?![\\p{L}\\p{N}])`, "giu"),
      replacement
    );
  }
  out = out.replace(INVOICE_LIKE_RE, "এই চালান");
  out = out.replace(PHONE_LIKE_RE, "ফোন নম্বর");
  return out;
}
export function manifest(files: Record<string, string>) {
  const entries = Object.entries(files).sort().map(([name, body]) => ({ name, bytes: Buffer.byteLength(body), sha256: createHash("sha256").update(body).digest("hex") }));
  return { format: "duemate-workspace-export/1", entries, manifestSha256: createHash("sha256").update(JSON.stringify(entries)).digest("hex"),
    exclusions: ["password hashes", "session cookies", "provider credentials", "secrets"] };
}
export function verifyManifest(files: Record<string, string>, m: ReturnType<typeof manifest>) {
  return manifest(files).manifestSha256 === m.manifestSha256;
}
export function usageCost(u: { input_tokens: number | null; output_tokens: number | null; audio_seconds: number | null },
  rate: { input_per_million_minor: number | null; output_per_million_minor: number | null; audio_per_hour_minor: number | null } | null) {
  if (!rate) return { costMinor: null as number | null, label: "unknown — no rate card" };
  let total = 0, known = true;
  // Unknown stays unknown: a dimension whose usage AND rate are
  // both null is NOT a known zero (v0.23.4 audit) — only an explicit
  // rate of 0 (rate card says this dimension is free) makes an
  // unmeasured dimension a known zero contribution, and only a
  // measured usage of 0 makes an unpriced dimension zero.
  const add = (v: number | null, per: number | null, div: number) => {
    if (per === 0 || v === 0) return; // explicitly free, or nothing used
    if (v === null || per === null) { known = false; return; }
    total += v * per / div;
  };
  add(u.input_tokens, rate.input_per_million_minor, 1e6); add(u.output_tokens, rate.output_per_million_minor, 1e6); add(u.audio_seconds, rate.audio_per_hour_minor, 3600);
  return { costMinor: known ? Math.round(total) : null, label: known ? "measured from provider usage × rate card" : "unknown — missing usage or rate, never shown as zero" };
}
