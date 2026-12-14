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
  const labour = i.staff * i.hoursPerMonth * i.costPerHour;
  const saving = Math.round(labour * Math.min(100, Math.max(0, i.reductionPct)) / 100);
  return { labour, potentialSaving: saving, breakEvenSubscription: Math.max(0, saving - i.otherCost),
    netAtSubscription: i.subscription === null ? null : saving - i.otherCost - i.subscription,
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
  if (inQuiet) return { allowed: false, reason: `Quiet hours (${fmtMin(qsm)}–${fmtMin(qem)} Asia/Dhaka).`, reconsider: `${fmtMin(qem)} Dhaka`, humanReview: false };
  if (i.attempts7d >= max) return { allowed: false, reason: `Contact-frequency limit (${max} attempts / 7 days).`, reconsider: "When the 7-day window clears", humanReview: false };
  if (i.hoursSinceLast !== null && i.hoursSinceLast < cool) return { allowed: false, reason: `Cooldown (${cool}h between attempts).`, reconsider: `In ${Math.ceil(cool - i.hoursSinceLast)}h`, humanReview: false };
  return { allowed: true, reason: i.intent === "cannot_pay_now" ? "Temporary inability noted; normal respectful follow-up allowed within limits." : i.intent === "declines_proposal" ? "Proposal declined — not consent withdrawal; follow-up allowed within limits." : "No blocking policy condition.", reconsider: "Now", humanReview: false };
}
/** Allowlist: only these fields may leave for an external AI provider. */
export function aiPayload(input: Record<string, unknown>) {
  const allowed = ["intent", "amount", "date", "language", "clarification_kind"] as const;
  const out: Record<string, unknown> = {};
  for (const k of allowed) if (input[k] !== undefined) out[k] = input[k];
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
  const add = (v: number | null, per: number | null, div: number) => { if (v === null || per === null) { if (v !== null || per !== null) known = false; } else total += v * per / div; };
  add(u.input_tokens, rate.input_per_million_minor, 1e6); add(u.output_tokens, rate.output_per_million_minor, 1e6); add(u.audio_seconds, rate.audio_per_hour_minor, 3600);
  return { costMinor: known ? Math.round(total) : null, label: known ? "measured from provider usage × rate card" : "unknown — missing usage or rate, never shown as zero" };
}
