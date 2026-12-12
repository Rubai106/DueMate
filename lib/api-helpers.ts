// Small shared helpers for route handlers (v0.22.0).
import { NextResponse } from "next/server";
import { RouteError } from "./db.ts";

export const dhakaToday = (): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

export function routeErrorResponse(e: unknown): Response {
  if (e instanceof RouteError) return NextResponse.json({ error: e.message }, { status: e.status });
  throw e;
}

export function positiveInt(v: unknown): number | null {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n <= 2147483647 ? n : null;
}
