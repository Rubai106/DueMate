// v0.27.2 (P1) — immediate late-delivery state. When a delivery is
// recorded, the confirm answer carries the shift the server applied.
// The panels apply it to what is already on screen at once, instead
// of waiting for a router refresh that the live E2E showed landing
// late or not at all (confirmed list / two-way record / close-out
// kept the old date until a manual refresh). Pure and shared by
// PromisePanel and ConfirmedCommitments so both read the same
// immediate state; once refreshed props catch up, props win again.
export interface DeliveryShiftDetail {
  promiseId: number;
  promisedDate: string;
  originalPromisedDate: string | null;
  deliveryLateDays: number;
}

export interface ShiftablePromise {
  promisedDate: string;
  originalPromisedDate?: string | null;
  deliveryLateDays?: number;
}

/** The row as it should read immediately after the delivery answer.
 *  If the row already carries the shifted date (refreshed props),
 *  it is returned unchanged. */
export function applyDeliveryShift<T extends ShiftablePromise>(
  row: T,
  detail: DeliveryShiftDetail | undefined
): T {
  if (!detail) return row;
  if (
    row.promisedDate === detail.promisedDate &&
    (row.deliveryLateDays ?? detail.deliveryLateDays) === detail.deliveryLateDays
  ) {
    return row;
  }
  return {
    ...row,
    promisedDate: detail.promisedDate,
    originalPromisedDate: detail.originalPromisedDate,
    deliveryLateDays: detail.deliveryLateDays,
  };
}
