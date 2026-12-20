import { NextResponse } from "next/server";
import { requireAdminUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { withTx } from "@/lib/db";
import { resolveContactWindow, windowLabel } from "@/lib/contact-window";

export const runtime = "nodejs";

// v0.26.0 — the owner sets the workspace contact window (the hours staff
// may call, visit or send bill links). It is stored in the same
// collection_policy_settings row the policy engine reads, so Settings,
// every button and every server check use one value. Whole hours: the
// window may open 06:00–12:00 and must close 18:00–23:00 (the table's
// own CHECK limits). Each change is kept in workspace_changes.
export async function POST(req: Request) {
  const owner = await requireAdminUser(req);
  if (owner instanceof Response) return owner;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const open = Number(body?.openHour), close = Number(body?.closeHour);
  if (!Number.isInteger(open) || open < 6 || open > 12)
    return NextResponse.json({ error: "Contact may start between 06:00 and 12:00." }, { status: 400 });
  if (!Number.isInteger(close) || close < 18 || close > 23)
    return NextResponse.json({ error: "Contact must stop between 18:00 and 23:00." }, { status: 400 });
  const result = await withTx(async (c) => {
    const prev = (await c.query("SELECT * FROM collection_policy_settings WHERE distributor_id=$1 FOR UPDATE", [owner.distributorId])).rows[0] ?? null;
    const before = windowLabel(resolveContactWindow(prev));
    const after = windowLabel({ openMin: open * 60, closeMin: close * 60, source: "workspace" });
    if (prev) {
      await c.query("UPDATE collection_policy_settings SET quiet_start_hour=$2, quiet_end_hour=$3, updated_by=$4, updated_at=now() WHERE distributor_id=$1",
        [owner.distributorId, close, open, `staff:${owner.username}`]);
    } else {
      await c.query(`INSERT INTO collection_policy_settings(distributor_id, quiet_start_hour, quiet_end_hour, updated_by)
                     VALUES($1,$2,$3,$4)`, [owner.distributorId, close, open, `staff:${owner.username}`]);
    }
    if (before !== after || !prev)
      await c.query("INSERT INTO workspace_changes(distributor_id, actor_id, field, old_value, new_value) VALUES($1,$2,'contact_window',$3,$4)",
        [owner.distributorId, owner.id, before, after]);
    return { status: 200, window: after };
  });
  return NextResponse.json(result, { status: result.status });
}
