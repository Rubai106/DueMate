// Consent provenance, in one plain line (v0.15.1, Batch 4, audit
// J-P1-07 — honest-labelling option): wherever a call can be placed,
// the row says how the permission to call was granted, in the same
// words everywhere. A staff toggle is labelled exactly that — never
// as verified retailer consent — because only a retailer channel
// (the retailer themself, by phone or in person) counts as retailer
// consent.
//
// STRICT CONSENT IS NOW IMPLEMENTED (v0.19.0, item A1): a call
// requires a RECORDED retailer grant — consent version +
// timestamp — and a staff toggle alone does NOT authorise one.
// hasCallConsent below is the gate rule, and lib/call.ts
// canPhoneCall enforces it.
//
// THE DEMO EXEMPTION, EXPLICIT: the five seeded demo shops carry a
// recorded demo grant (channel 'seed-demo', consent_version
// 'demo-1', granted at seed time — migrations/0003_consent.js and
// prisma/seed.mjs), so the demo/pitch flow still works. It is a
// recorded grant with a version + timestamp, not a hole in the gate:
// hasCallConsent allows 'seed-demo' ONLY with version 'demo-1' and
// a timestamp, and the label still says "Sample shop — practice
// only, not real consent", never "verified". Real shops get no record until the
// retailer themself grants — on their own link page (/retailer,
// channel 'retailer-link'), on a call ('retailer-phone'), or in
// person ('retailer-in-person').
//
// The four verdict strings are the same words as PolicyPanel.tsx's
// provenanceLine — that copy is pinned by
// tests/review-01116-demo-flow.test.ts, so the two copies are kept
// in sync by tests/consent-labelling-0151.test.ts, which asserts
// both files carry the same verdicts. If the wording changes, change
// both files and both tests.

/** The permission record fields this verdict reads. Structural, not
 *  the full PermissionRow from lib/db.ts — this module stays free of
 *  the database so the queue page, the call panels, and the tests can
 *  all use it without opening a DB. consent_version /
 *  consent_granted_at are the recorded grant (v0.19.0, item A1);
 *  older callers that only carry channel + calls_allowed still
 *  work — the fields are optional and a missing grant reads as no
 *  consent, never as consent. */
export interface ConsentRecord {
  withdrawn_at?:string|null;
  scope?:string;
  calls_allowed: number;
  channel: string;
  consent_version?: string | null;
  consent_granted_at?: string | null;
}

/** The call gate's consent rule (v0.19.0, item A1 — strict consent):
 *  a shop may be called ONLY on a recorded grant with a version +
 *  timestamp. A retailer-channel grant ('retailer-phone',
 *  'retailer-in-person', 'retailer-link') counts when it carries a
 *  consent version and a timestamp — a row that claims the channel
 *  but records no grant does not. A staff toggle ('staff-toggle')
 *  NEVER counts, however the row is labelled: the toggle flips the
 *  row but records no consent, so it cannot authorise a call. The
 *  demo exemption: a seeded demo shop (channel 'seed-demo') counts
 *  ONLY with the recorded demo grant — consent_version 'demo-1'
 *  and a timestamp — so the demo/pitch flow works on a recorded
 *  grant, not on an unchecked channel. Anything else (no record,
 *  revoked, unknown channel, missing version/timestamp) is blocked. */
export function consentKind(record:ConsentRecord|null|undefined) {
  if(!record || record.calls_allowed!==1 || record.withdrawn_at) return "blocked";
  if(!record.consent_granted_at || !Number.isFinite(Date.parse(record.consent_granted_at)) || (record.scope && record.scope!=="ai-calls")) return "unverified";
  if(record.channel==="seed-demo" && record.consent_version==="demo-1") return "demo";
  if(record.consent_version!=="1") return "unverified";
  if(record.channel==="retailer-link") return "retailer";
  if(["retailer-phone","retailer-in-person"].includes(record.channel)) return "attested";
  return "unverified";
}
export function hasCallConsent(record:ConsentRecord|null|undefined):boolean {
  return ["retailer","attested"].includes(consentKind(record));
}
export function consentVerdict(record:ConsentRecord|null|undefined):string {
  switch(consentKind(record)) {
    case "retailer": return "Verified retailer consent";
    case "attested": return "Staff-attested retailer consent";
    case "demo": return "Sample shop — practice only, not real consent";
    case "unverified": return "Incomplete or staff-only grant — calls blocked";
    default: return "No permission — calls blocked";
  }
}

/** Why calls are blocked for consent, or null when they are not.
 *  One derivation for every surface (queue, practice, policy panel)
 *  so a blocked shop always carries the same unblock guidance —
 *  practice used to hard-code null and showed a bare "no permission".
 *  A demo grant counts as unblocked only in the sample workspace. */
export type ConsentBlockedState =
  | "never-granted"
  | "withdrawn"
  | "switched-off"
  | "incomplete";

export function consentBlockedState(
  record: ConsentRecord | null | undefined,
  opts: { demoWorkspace?: boolean } = {}
): ConsentBlockedState | null {
  const kind = consentKind(record);
  if (kind === "retailer" || kind === "attested") return null;
  if (kind === "demo" && opts.demoWorkspace) return null;
  if (!record) return "never-granted";
  if (record.withdrawn_at)
    return String(record.channel).startsWith("retailer") ? "withdrawn" : "switched-off";
  if (kind === "unverified" || kind === "demo") return "incomplete";
  return "switched-off";
}
