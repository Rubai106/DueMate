import { NextResponse } from "next/server";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { getPool } from "@/lib/db";
import { readFileSync } from "node:fs";
const version = (() => { try { return JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")).version as string; } catch { return "unknown"; } })();

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// v0.22.0 — readiness for a load balancer or uptime check: 200 only when
// the database answers and every migration in the release is applied;
// 503 otherwise. Reveals no configuration, versions of secrets or row data.
// /api/health stays the liveness + provider-reachability check.
export async function GET() {
  const started = Date.now();
  let database = false;
  let pendingMigrations: number | null = null;
  try {
    const client = await getPool().connect();
    try {
      await client.query("SELECT 1");
      database = true;
      const files = readdirSync(join(process.cwd(), "migrations")).filter((f) => /^\d+_.*\.js$/.test(f)).map((f) => f.replace(/\.js$/, ""));
      const applied = new Set((await client.query<{ name: string }>("SELECT name FROM pgmigrations")).rows.map((r) => r.name));
      pendingMigrations = files.filter((f) => !applied.has(f)).length;
    } finally {
      client.release();
    }
  } catch {
    // reported below as not ready
  }
  const ready = database && pendingMigrations === 0;
  return NextResponse.json(
    { status: ready ? "ready" : "not_ready", version, database: database ? "ok" : "unreachable", pendingMigrations, checkedInMs: Date.now() - started },
    { status: ready ? 200 : 503, headers: { "Cache-Control": "no-store" } }
  );
}
