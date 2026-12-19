import { NextResponse } from "next/server";
import { requireAdminUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { withTx } from "@/lib/db";

export const runtime = "nodejs";

// v0.25.0 — the owner edits the business name and the owner's name shown to
// retailers. Each change is kept in workspace_changes (append-only). The
// owner's mobile number is not editable here: it is verified at sign-up,
// and changing it is a platform-support action.
export async function POST(req: Request) {
  const owner = await requireAdminUser(req);
  if (owner instanceof Response) return owner;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const fields: [string, string][] = [];
  for (const [key, col, label] of [["name", "name", "Business name"], ["ownerName", "owner_name", "Owner's name"]] as const) {
    if (body?.[key] === undefined) continue;
    const v = String(body[key]).trim().replace(/\s+/g, " ");
    if (v.length < 2 || v.length > 120) return NextResponse.json({ error: `${label}: 2–120 characters.` }, { status: 400 });
    fields.push([col, v]);
  }
  if (!fields.length) return NextResponse.json({ error: "Nothing to change." }, { status: 400 });
  const result = await withTx(async (c) => {
    const ws = (await c.query("SELECT name, owner_name FROM distributors WHERE id=$1 FOR UPDATE", [owner.distributorId])).rows[0];
    if (!ws) return { status: 404, error: "Workspace not found" };
    for (const [col, v] of fields) {
      if (ws[col] === v) continue;
      await c.query(`UPDATE distributors SET ${col}=$1 WHERE id=$2`, [v, owner.distributorId]);
      await c.query("INSERT INTO workspace_changes(distributor_id, actor_id, field, old_value, new_value) VALUES($1,$2,$3,$4,$5)",
        [owner.distributorId, owner.id, col, ws[col] ?? null, v]);
    }
    return { status: 200 };
  });
  return NextResponse.json(result, { status: result.status });
}
