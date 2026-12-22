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
// - then the current LOCKED promise, then the expired and set-aside ones,
//   newest first: the latest agreement replaced the ones before it. A
//   part-paid locked promise reserves its part; the others take money only
//   when covered in full, so an uncovered promise never blocks another.
// - once a bill is fully paid, a promise needs only what was still payable
//   after it was made (promiseNeeds): a credit note, or money already on its
//   way, must not leave a retailer who paid everything as "missed".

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
  /** In REVIEW because it lost its money to a reversal or was set aside
   *  (REKEEPABLE_SQL): real money that covers it later keeps it. */
  unkept?: boolean;
  /** Taka that keeps it, when less than the amount (see promiseNeeds). */
  need?: number;
}

export const needOf = (p: CoveragePromise) => p.need ?? p.amount;

/** The promises with `need` set for a bill of `payable` taka (face less
 *  approved credits) and this money on it. Only a bill the money pays in
 *  full lowers a need, and never to nothing: a bill closed by credits alone
 *  keeps no promise. */
export function promiseNeeds<T extends CoveragePromise>(promises: T[], payments: CoveragePayment[], payable: number): T[] {
  if (payments.reduce((sum, m) => sum + m.amount, 0) < payable) return promises;
  return promises.map((p) => {
    const left = payable - payments.filter((m) => m.receivedAt < p.createdAt).reduce((sum, m) => sum + m.amount, 0);
    return left > 0 && left < p.amount ? { ...p, need: left } : p;
  });
}

/** Taka of verified money covering each promise, 0..needOf. */
export function promiseCoverage(promises: CoveragePromise[], payments: CoveragePayment[]): Map<number, number> {
  const covered = new Map<number, number>(promises.map((p) => [p.id, 0]));
  const pool = [...payments]
    .sort((a, b) => a.receivedAt - b.receivedAt || a.id - b.id)
    .map((p) => ({ ...p, left: p.amount }));
  const eligible = (p: CoveragePromise) => pool.filter((m) => m.left > 0 && m.receivedAt >= p.createdAt);
  const take = (p: CoveragePromise, from: typeof pool) => {
    let need = needOf(p) - covered.get(p.id)!;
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
    if (from.reduce((sum, m) => sum + m.left, 0) >= needOf(p)) take(p, from);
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
  for (const p of promises.filter((x) => (x.status === "BROKEN" && x.expired) || (x.status === "REVIEW" && x.unkept)).sort((a, b) => b.id - a.id)) takeIfWhole(p);
  return covered;
}
