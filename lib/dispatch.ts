// Is physical phone dispatch enabled on this deployment? (v0.21.2)
//
// The same condition middleware.ts enforces before /api/call/outbound and
// /api/calls/auto/tick: dispatch needs DUEMATE_ALLOW_REAL_DISPATCH=true and
// never runs on a disposable demo dataset. Pages use it to show phone
// controls only when they can actually work — a button that always answers
// "Physical dispatch is disabled" is not shown. This reads environment
// flags only; it does not touch any telephony integration.
export function physicalDispatchEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.DUEMATE_ALLOW_REAL_DISPATCH === "true" && env.DUEMATE_DEMO_DATASET !== "true";
}
