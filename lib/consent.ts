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

import { dhakaDateOf } from "./dates.ts";

/** v0.28.0 (AUTH-1, F13): THE no-contact rule, as SQL over a
 *  shop_permissions row aliased p. Used by the contact policy, the contact
 *  status and the permissions route, so a screen can never offer a visit or
 *  link the server refuses.
 *
 *  Two ways to be "do not contact":
 *  1. Calls are off on any channel other than a plain staff switch or phone
 *     correction (those two stop calls only; an OFF row of unknown origin
 *     may be a real opt-out, so it stays blocked).
 *  2. The current row is only a staff switch or phone correction, ON or
 *     OFF, and the last thing the retailer themself said was no. Before
 *     v0.28.0 a staff switch could overwrite an opt-out in both directions;
 *     this reads the retailer's word from the history instead. A later yes
 *     from the retailer, or one the owner recorded, is itself the last word.
 *  Refusals the phone-change trigger wrote on a retailer channel before
 *  migration 0039 are not the retailer's word; they share their timestamp
 *  with the contact assignment that trigger closed. */
const LAST_RETAILER_WORD = `FROM consent_events ce
         WHERE ce.shop_id = p.shop_id AND ce.channel LIKE 'retailer%'
           AND (ce.allowed OR NOT EXISTS (SELECT 1 FROM contact_assignments ca
                 WHERE ca.shop_id = ce.shop_id AND ca.valid_until = ce.recorded_at))
         ORDER BY ce.id DESC LIMIT 1)`;
export const NO_CONTACT_SQL = `(CASE WHEN p.channel IN ('staff-toggle', 'contact-change')
    THEN (SELECT NOT ce.allowed ${LAST_RETAILER_WORD} IS TRUE
    ELSE (p.withdrawn_at IS NOT NULL OR p.calls_allowed = false) END)`;
/** When the "no" that NO_CONTACT_SQL reads was said. Meaningful only for a
 *  retailer it calls opted out: the staff write's own time is not it. */
export const NO_CONTACT_AT_SQL = `(CASE WHEN p.channel IN ('staff-toggle', 'contact-change')
    THEN (SELECT ce.recorded_at ${LAST_RETAILER_WORD}
    ELSE coalesce(p.withdrawn_at, p.captured_at) END)`;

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
  /** 1/0 from lib/db.ts row conversion; a raw pg boolean from a
   *  hand-built record means the same thing and must not flip the
   *  gate (deterministic: same grant, same verdict, either shape). */
  calls_allowed: number | boolean;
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
  if(!record || (record.calls_allowed!==1 && record.calls_allowed!==true) || record.withdrawn_at) return "blocked";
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
  // v0.26.0: a corrected phone number ends the old grant; it is not an opt-out.
  if (record.channel === "contact-change") return "never-granted";
  if (record.withdrawn_at)
    return String(record.channel).startsWith("retailer") ? "withdrawn" : "switched-off";
  if (kind === "unverified" || kind === "demo") return "incomplete";
  return "switched-off";
}

/** THE practice consent gate — one derivation for the Practice page
 *  picker, the sample script and the server call gate
 *  (lib/call.ts canPhoneCall), so the same invoice can never look
 *  startable in the UI and then be refused by the server (or the
 *  reverse) on the same record. Deterministic: the verdict depends
 *  only on the permission record and whether this is the sample
 *  scope (disposable demo dataset OR a seeded sample workspace —
 *  lib/db.ts isSampleScopeWorkspace / isSampleScopeForInvoice, the
 *  same scope bKash sandbox uses). A seed-demo grant starts practice
 *  ONLY inside that scope; outside it the reason says so instead of
 *  a bare "no permission". When a practice stop/dispute in the
 *  sample scope changes the record, the next verdict changes with
 *  it — and `reason` names that change (withdrawn, switched off…)
 *  so a later block on a previously-started invoice is explained,
 *  never mysterious. */
export interface PracticeConsentGate {
  allowed: boolean;
  kind: ReturnType<typeof consentKind>;
  blockedState: ConsentBlockedState | null;
  label: string;
  reason: string;
}

export function practiceConsentGate(
  record: ConsentRecord | null | undefined,
  opts: { demoWorkspace?: boolean } = {}
): PracticeConsentGate {
  const kind = consentKind(record);
  const blockedState = consentBlockedState(record, opts);
  const label = consentVerdict(record);
  const withdrawnDay = record?.withdrawn_at ? dhakaDateOf(record.withdrawn_at) : null;
  const reason =
    kind === "retailer"
      ? "Verified retailer consent is on record — practice may start."
      : kind === "attested"
        ? "Staff-attested retailer consent is on record — practice may start."
        : kind === "demo" && opts.demoWorkspace
          ? "Sample-shop grant — practice may start in this sample workspace. It is not real consent."
          : kind === "demo"
            ? "Sample-shop grant only — practice with this shop is blocked outside the sample workspace, because a sample grant is not real consent. The retailer must grant permission (their link, by phone, or in person) before this shop can be used."
            : blockedState === "withdrawn"
              ? `Consent was withdrawn${withdrawnDay ? ` on ${withdrawnDay}` : ""} — practice is blocked until the retailer grants permission again (their link, by phone, or in person). A staff switch alone does not unblock it.`
              : blockedState === "switched-off"
                ? `Call permission is switched off${withdrawnDay ? ` (since ${withdrawnDay})` : ""} — practice is blocked until the retailer grants permission (their link, by phone, or in person). A staff switch alone does not unblock it.`
                : blockedState === "incomplete"
                  ? "The permission on record is incomplete or staff-only — practice is blocked until the retailer grants permission (their link, by phone, or in person), recorded with its version and time."
                  : "No retailer permission is on record — practice is blocked until the retailer grants it (their link, by phone, or in person).";
  return { allowed: blockedState === null, kind, blockedState, label, reason };
}
