// The break-even sum on its own, so the calculator can run in the browser
// (lib/intelligence.ts needs node:crypto). tests/office-pages.test.ts holds it
// equal to roi() there.
export function roi(i: { staff: number; hoursPerMonth: number; costPerHour: number; reductionPct: number; subscription: number | null; otherCost: number }) {
  // Negative or non-finite inputs count as 0, and are named so the page can say so.
  const nonNeg = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0);
  const invalidInputs = ([
    ["staff", i.staff], ["hoursPerMonth", i.hoursPerMonth], ["costPerHour", i.costPerHour],
    ["otherCost", i.otherCost], ...(i.subscription === null ? [] : [["subscription", i.subscription]] as [string, number][]),
  ] as [string, number][]).filter(([, v]) => !Number.isFinite(v) || v < 0).map(([k]) => k);
  const labour = nonNeg(i.staff) * nonNeg(i.hoursPerMonth) * nonNeg(i.costPerHour), otherCost = nonNeg(i.otherCost);
  const subscription = i.subscription === null ? null : nonNeg(i.subscription);
  const effectiveReductionPct = Math.min(100, Math.max(0, i.reductionPct));
  const saving = Math.round(labour * effectiveReductionPct / 100);
  return { labour, potentialSaving: saving, effectiveReductionPct,
    reductionClamped: effectiveReductionPct !== i.reductionPct,
    breakEvenSubscription: Math.max(0, saving - otherCost),
    netAtSubscription: subscription === null ? null : saving - otherCost - subscription, invalidInputs,
    label: "Assumption-based scenario. Not measured savings; promises are never assumed to become collections.",
    sensitivity: [0, 10, 25, 50].map(p => ({ reductionPct: p, potentialSaving: Math.round(labour * p / 100) })) };
}
