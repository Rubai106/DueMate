import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { withTx } from "@/lib/db";
import { bookkeepingGate } from "@/lib/workspace";

export const runtime = "nodejs";

// v0.25.0 — edit a retailer's name and contact preference. Every change is
// recorded in shop_changes (append-only, migration 0033). Renaming needs
// the owner or accountant; any office role may record how the retailer
// prefers to be contacted. Phone corrections keep their own audited route
// (PATCH /api/shops, owner only); call permission keeps /api/permissions.
const PREFS = ["phone", "in_person", "retailer_link", "whatsapp"];

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireStaffUser(req);
  if (user instanceof Response) return user;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const shopId = positiveInt((await params).id) ?? 0;
  const body = await req.json().catch(() => null);
  if (!Number.isSafeInteger(shopId) || shopId <= 0 || !body) return NextResponse.json({ error: "Choose the retailer." }, { status: 400 });
  const changes: [string, string | null][] = [];
  if (body.name !== undefined) {
    const name = String(body.name).trim().replace(/\s+/g, " ");
    if (name.length < 2 || name.length > 120) return NextResponse.json({ error: "Enter a name of 2–120 characters." }, { status: 400 });
    if (user.role !== "admin" && user.role !== "accountant") return NextResponse.json({ error: "Only the owner or accountant can rename a retailer." }, { status: 403 });
    changes.push(["name", name]);
  }
  if (body.preferredContact !== undefined) {
    const pref = body.preferredContact === "" || body.preferredContact === null ? null : String(body.preferredContact);
    if (pref !== null && !PREFS.includes(pref)) return NextResponse.json({ error: "Choose how the retailer prefers to be contacted." }, { status: 400 });
    changes.push(["preferred_contact", pref]);
  }
  if (body.contactNote !== undefined) {
    const note = String(body.contactNote ?? "").trim();
    if (note.length > 300) return NextResponse.json({ error: "Keep the note under 300 characters." }, { status: 400 });
    changes.push(["contact_note", note || null]);
  }
  if (body.address !== undefined) {
    const address = String(body.address ?? "").replace(/\s+/g, " ").trim();
    if (address.length > 300) return NextResponse.json({ error: "Keep the address under 300 characters." }, { status: 400 });
    changes.push(["address", address || null]);
  }
  if (changes.length === 0) return NextResponse.json({ error: "Nothing to change." }, { status: 400 });
  const gate = await bookkeepingGate(user.distributorId);
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const result = await withTx(async (c) => {
    const shop = (await c.query("SELECT id, name, preferred_contact, contact_note, address FROM shops WHERE id=$1 AND distributor_id=$2 FOR NO KEY UPDATE",
      [shopId, user.distributorId])).rows[0];
    if (!shop) return { status: 404, error: "Retailer not found" };
    let changed = 0;
    for (const [field, value] of changes) {
      const old = shop[field] ?? null;
      if (old === value) continue;
      await c.query(`UPDATE shops SET ${field}=$1 WHERE id=$2`, [value, shopId]);
      await c.query("INSERT INTO shop_changes(shop_id, distributor_id, actor_id, field, old_value, new_value) VALUES($1,$2,$3,$4,$5,$6)",
        [shopId, user.distributorId, user.id, field, old, value]);
      changed++;
    }
    return { status: 200, changed };
  });
  return NextResponse.json(result, { status: result.status });
}
