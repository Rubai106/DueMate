import { NextResponse } from "next/server";
import { requireStaff, requireAdmin, getSessionUser } from "@/lib/auth";
import { getAutoCallSettings, saveAutoCallSettings, type AutoCallSettings } from "@/lib/db";
import { requireCsrf } from "@/lib/csrf";

export const runtime = "nodejs";

// Auto-call settings (v0.11.14; per-distributor since v0.11.17). GET: any staff member reads the
// the settings of their own distributor (and their own role, so the UI knows whether the form is
// editable). POST: admin only, strict validation — a bad value is a
// 400 with the reason, never a silent clamp.
export async function GET(req: Request) {
  const staff = await requireStaff(req);
  if (staff) return staff;
  const user = await getSessionUser(req);
  return NextResponse.json({ settings: await getAutoCallSettings(user?.distributorId ?? 1), role: user?.role ?? "staff" });
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export async function POST(req: Request) {
  const admin = await requireAdmin(req);
  if (admin) return admin;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const user = await getSessionUser(req);
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "settings body is required" }, { status: 400 });
  }
  const patch: Partial<AutoCallSettings> = {};
  if ("enabled" in body) {
    if (typeof body.enabled !== "boolean") {
      return NextResponse.json({ error: "enabled must be true or false" }, { status: 400 });
    }
    patch.enabled = body.enabled;
  }
  for (const key of ["windowStart", "windowEnd"] as const) {
    if (key in body) {
      if (typeof body[key] !== "string" || !HHMM.test(body[key])) {
        return NextResponse.json({ error: `${key} must be HH:MM (24-hour)` }, { status: 400 });
      }
      patch[key] = body[key];
    }
  }
  if ("daysOverdue" in body) {
    if (!Number.isInteger(body.daysOverdue) || body.daysOverdue < 0 || body.daysOverdue > 30) {
      return NextResponse.json({ error: "daysOverdue must be a whole number from 0 to 30" }, { status: 400 });
    }
    patch.daysOverdue = body.daysOverdue;
  }
  if ("maxPerDay" in body) {
    if (!Number.isInteger(body.maxPerDay) || body.maxPerDay < 1 || body.maxPerDay > 5) {
      return NextResponse.json({ error: "maxPerDay must be a whole number from 1 to 5" }, { status: 400 });
    }
    patch.maxPerDay = body.maxPerDay;
  }
  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: "no settings to save" }, { status: 400 });
  }
  return NextResponse.json({ settings: await saveAutoCallSettings(patch, user?.distributorId ?? 1) });
}
