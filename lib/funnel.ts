// Onboarding funnel (v0.23.1) — aggregate milestones, no PII.
//
// One row per (workspace, milestone): workspace_created -> first_shop
// -> first_invoice -> first_retailer_link. The unique constraint makes
// recording idempotent and "first" literal — a second shop records
// nothing. There are deliberately no name/phone/email/free-text
// columns; the only identity is the workspace (distributor) id, which
// aggregate reporting never needs to expose per-row.
//
// Wiring: register route (workspace_created), shops POST (first_shop),
// invoices POST (first_invoice), retailer-links POST
// (first_retailer_link) — all through recordFunnelEventSafe, so a
// telemetry failure can never break the user's actual action.

import { getPool } from "./db.ts";

export const FUNNEL_EVENTS = [
  "workspace_created",
  "first_shop",
  "first_invoice",
  "first_retailer_link",
] as const;
export type FunnelEvent = (typeof FUNNEL_EVENTS)[number];

const SOURCES = ["app", "api", "import", "test"] as const;
export type FunnelSource = (typeof SOURCES)[number];

/** Record a milestone. Returns true only when this call inserted the
 *  row (i.e. it really was the first time). Throws on invalid input. */
export async function recordFunnelEvent(
  distributorId: number,
  event: FunnelEvent,
  source: FunnelSource = "app"
): Promise<boolean> {
  if (!Number.isSafeInteger(distributorId) || distributorId <= 0) {
    throw new Error(`invalid distributorId: ${distributorId}`);
  }
  if (!(FUNNEL_EVENTS as readonly string[]).includes(event)) {
    throw new Error(`unknown funnel event: ${event}`);
  }
  if (!(SOURCES as readonly string[]).includes(source)) {
    throw new Error(`unknown funnel source: ${source}`);
  }
  const res = await getPool().query(
    `INSERT INTO funnel_events(distributor_id,event_type,source)
     VALUES($1,$2,$3) ON CONFLICT(distributor_id,event_type) DO NOTHING RETURNING id`,
    [distributorId, event, source]
  );
  return res.rows.length > 0;
}

/** Fire-and-forget variant for request paths: never throws, so funnel
 *  telemetry can never fail workspace/shop/invoice/link creation. */
export async function recordFunnelEventSafe(
  distributorId: number,
  event: FunnelEvent,
  source: FunnelSource = "app"
): Promise<void> {
  try {
    await recordFunnelEvent(distributorId, event, source);
  } catch (e) {
    console.error("[DueMate] funnel record failed:", e instanceof Error ? e.message : e);
  }
}

export interface FunnelAggregate {
  /** Workspaces that reached each milestone. */
  counts: Record<FunnelEvent, number>;
  /** Share of workspace_created reaching each later milestone (0..1),
   *  null when no workspace exists yet. */
  conversionFromWorkspaceCreated: Record<FunnelEvent, number | null>;
}

/** Aggregate counts only — no per-workspace rows leave this function. */
export async function funnelAggregate(): Promise<FunnelAggregate> {
  const res = await getPool().query(
    `SELECT event_type, count(*)::int AS n FROM funnel_events GROUP BY event_type`
  );
  const counts = Object.fromEntries(FUNNEL_EVENTS.map((e) => [e, 0])) as Record<FunnelEvent, number>;
  for (const row of res.rows as { event_type: FunnelEvent; n: number }[]) {
    if (row.event_type in counts) counts[row.event_type] = Number(row.n);
  }
  const base = counts.workspace_created;
  const conversion = Object.fromEntries(
    FUNNEL_EVENTS.map((e) => [e, base === 0 ? null : counts[e] / base])
  ) as Record<FunnelEvent, number | null>;
  return { counts, conversionFromWorkspaceCreated: conversion };
}
