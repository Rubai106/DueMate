// Pilot evidence (v0.11.16, review item 8) — the Overview's pilot
// panel reads ONLY this hook. Today there is no pilot data anywhere
// in the repo (no pilot records, LOIs, quotes or traction figures
// exist to show), so the hook returns { hasData: false } and the
// panel renders its honest empty state.
//
// WHERE REAL DATA GOES: when a real pilot runs, add its measured
// figures here — and only here — as plain values (counts from the
// pilot's own records, quotes in the retailer's own words, with
// their permission). Never invent a number, an LOI, a quote or a
// traction claim to fill this in: the panel must stay empty until
// real data is added. Pure functions only (no node:* imports): safe
// to import from server and client components alike.
export interface PilotQuote {
  shop: string;
  text: string;
}

export interface PilotEvidence {
  /** False until a real pilot's measured data is added below. */
  hasData: boolean;
  /** Distributors running DueMate in the pilot. */
  distributorCount?: number;
  /** Shops in the pilot. */
  shopCount?: number;
  /** Matched payments collected during the pilot, in taka. */
  collectedTotal?: number;
  /** Share of pilot promises kept, 0–100, or null when unmeasured. */
  promiseKeptPct?: number | null;
  /** Quotes in the retailer's own words, with their permission. */
  quotes?: PilotQuote[];
  /** One plain-language line about what the pilot covered. */
  note?: string;
}

export function getPilotEvidence(): PilotEvidence {
  // No pilot data yet — see the comment at the top of this file.
  return { hasData: false };
}
