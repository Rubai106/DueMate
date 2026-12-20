// v0.26.0 — the order of "Who to contact", stated and implemented in one
// place so the sentence on the page is exactly the algorithm.
//
// Three groups, in this order:
//   now      — may be followed up (a call or visit could be started,
//              subject to the contact window and phone/permission);
//   waiting  — nothing to ask yet: cash or a credit note to verify, a
//              bKash payment in progress, a confirmed commitment or a
//              proposal awaiting the retailer, a callback date ahead, or
//              the weekly contact limit reached;
//   blocked  — must not be asked: disputed, held, with a person, or the
//              retailer asked not to be contacted.
// Inside every group: oldest due date first; same due date → larger
// remaining amount first; then retailers who kept every earlier
// commitment; then retailer name, then invoice number (so equal rows
// always come out in the same order). Pure — tests pin it directly.

export type WorkGroup = "now" | "waiting" | "blocked";

export interface WorkItem {
  id: number;
  group: WorkGroup;
  dueDateISO: string;
  remaining: number;
  keptAll: boolean;
  shopName: string;
  number: string;
}

export const GROUP_ORDER: Record<WorkGroup, number> = { now: 0, waiting: 1, blocked: 2 };

export const GROUP_LABEL: Record<WorkGroup, string> = {
  now: "Follow up now",
  waiting: "Waiting — nothing to ask yet",
  blocked: "Do not ask",
};

export const ORDER_RULE =
  "Most overdue first — the oldest due date is always at the top. Same due date: larger amount first, then retailers who kept every earlier commitment. Waiting and do-not-ask bills follow, in the same order.";

export function compareWork(a: WorkItem, b: WorkItem): number {
  return GROUP_ORDER[a.group] - GROUP_ORDER[b.group]
    || a.dueDateISO.localeCompare(b.dueDateISO)
    || b.remaining - a.remaining
    || Number(b.keptAll) - Number(a.keptAll)
    || a.shopName.localeCompare(b.shopName)
    || a.number.localeCompare(b.number)
    || a.id - b.id;
}

export function orderWorklist<T extends WorkItem>(items: T[]): T[] {
  return [...items].sort(compareWork);
}
