// v0.28.0 — the ONE answer to "which verified money covers which promise?".
// Closing a promise as kept, refusing a manual "kept", and re-checking a
// kept promise after a reversal all read this. Pure: no database, no clock.
//
// Rules:
// - money is used once, oldest receipt first;
// - a payment counts only for promises made before the money was handed
//   over (a promise is about money still to come);
// - a KEPT promise uses up the money that kept it, and nothing that was
//   verified after it was closed;
// - then the current LOCKED promise, then expired ones. A part-paid locked
//   promise reserves its part; an expired one takes money only when it is
//   covered in full, so an old uncovered promise never blocks a newer one.

export interface CoveragePayment {
  id: number;
  amount: number;
  /** When the money was first recorded as received (any one unit). */
  receivedAt: number;
  /** When it became verified money on this bill (same unit). */
  verifiedAt: number;
}

export interface CoveragePromise {
  id: number;
  amount: number;
  status: string;
  createdAt: number;
  /** YYYY-MM-DD */
  promisedDate: string;
  /** Expired by date (not marked broken by a person). */
  expired: boolean;
  /** When it was closed as kept; null when unknown. */
  keptAt: number | null;
  /** Closed by the older rule, which compared the verification time. */
  legacyKept?: boolean;
}

/** Taka of verified money covering each promise, 0..amount. */
export function promiseCoverage(promises: CoveragePromise[], payments: CoveragePayment[]): Map<number, number> {
  const covered = new Map<number, number>(promises.map((p) => [p.id, 0]));
  const pool = [...payments]
    .sort((a, b) => a.receivedAt - b.receivedAt || a.id - b.id)
    .map((p) => ({ ...p, left: p.amount }));
  const eligible = (p: CoveragePromise) => pool.filter((m) => m.left > 0 && m.receivedAt >= p.createdAt);
  const take = (p: CoveragePromise, from: typeof pool) => {
    let need = p.amount - covered.get(p.id)!;
    for (const m of from) {
      if (need <= 0) break;
      const used = Math.min(need, m.left);
      m.left -= used;
      need -= used;
      covered.set(p.id, covered.get(p.id)! + used);
    }
  };
  const takeIfWhole = (p: CoveragePromise) => {
    const from = eligible(p);
    if (from.reduce((sum, m) => sum + m.left, 0) >= p.amount) take(p, from);
  };

  const keptAt = (p: CoveragePromise) => p.keptAt ?? Infinity;
  const kept = promises.filter((p) => p.status === "KEPT")
    .sort((a, b) => (keptAt(a) === keptAt(b) ? 0 : keptAt(a) - keptAt(b)) || a.id - b.id);
  for (const p of kept) {
    take(p, eligible(p).filter((m) => m.verifiedAt <= keptAt(p)));
    if (p.legacyKept) take(p, pool.filter((m) => m.left > 0 && m.verifiedAt >= p.createdAt && m.verifiedAt <= keptAt(p)));
  }

  const byDate = (a: CoveragePromise, b: CoveragePromise) =>
    (a.promisedDate < b.promisedDate ? -1 : a.promisedDate > b.promisedDate ? 1 : 0) || a.id - b.id;
  const locked = promises.filter((p) => p.status === "LOCKED").sort(byDate);
  for (const p of locked) takeIfWhole(p);
  for (const p of locked) take(p, eligible(p));
  for (const p of promises.filter((x) => x.status === "BROKEN" && x.expired).sort(byDate)) takeIfWhole(p);
  return covered;
}
