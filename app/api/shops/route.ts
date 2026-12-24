import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { parseTakaInput } from "@/lib/format";
import { assignShopsToRoute, createShop, findDuplicateShop, hasShopWithPhone, listRoutes, listShops, withTx } from "@/lib/db";
import { requireStaffUser, requireAdminUser } from "@/lib/auth";
import { canonicaliseBDPhone, isUsableBDPhone, DUPLICATE_PHONE_WARNING, PHONE_WARNING, PHONE_FORMAT_ERROR } from "@/lib/phones";
import { requireCsrf } from "@/lib/csrf";
import { shopLimitGate, bookkeepingGate } from "@/lib/workspace";
import { withPlanLock } from "@/lib/plan-locks";
import { recordFunnelEventSafe } from "@/lib/funnel";

export const runtime = "nodejs";

// v0.11.16, tenant isolation (review P0): a staff member lists only
// their own distributor's shops, and a shop they create lands in
// their own distributor — never another's.
export async function GET(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const shops=await listShops(session.distributorId);
  return NextResponse.json(shops.map(({id,name,phone})=>({id,name,phone})));
}

export async function POST(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const name = String(body?.name ?? "").trim();
  if (!name || name.length>160) return NextResponse.json({ error: "Enter the shop name." }, { status: 400 });
  // A typed phone must be a Bangladeshi mobile (013–019, or the
  // +880/880 spelling). Refusing a wrong number here means the typo
  // is fixed while the retailer is in front of staff, instead of the
  // shop silently having calls + WhatsApp off. Blank stays allowed:
  // a shop with no phone yet is legitimate and only warned about.
  const rawPhone = String(body?.phone ?? "").trim();
  if (rawPhone && !isUsableBDPhone(rawPhone))
    return NextResponse.json({ error: PHONE_FORMAT_ERROR }, { status: 400 });
  const address = String(body?.address ?? "").replace(/\s+/g, " ").trim();
  if (address.length > 300) return NextResponse.json({ error: "Keep the address under 300 characters." }, { status: 400 });
  // Who visits a shop is the owner's choice, as on the Routes page.
  const routeId = body?.routeId === undefined || body?.routeId === null || body?.routeId === "" ? null : positiveInt(body.routeId) ?? 0;
  if (routeId !== null) {
    if (session.role !== "admin") return NextResponse.json({ error: "Only the owner can put a shop on a route." }, { status: 403 });
    if (!(await listRoutes(session.distributorId)).some((r) => r.id === routeId)) return NextResponse.json({ error: "Choose one of your routes." }, { status: 400 });
  }
  const weeklyCap = parseTakaInput(body?.weeklyCap ?? 50000);
  if (!Number.isInteger(weeklyCap) || weeklyCap <= 0 || weeklyCap>2147483647)
    return NextResponse.json({ error: "The weekly cap must be a whole number of taka, more than ৳0." }, { status: 400 });
  // v0.21.0: trial workspaces are capped at 20 shops (approved
  // workspaces are never capped) — refused with a clear message,
  // never a silent failure. Gate + create run under the per-workspace
  // plan lock (lib/plan-locks.ts) so concurrent creates cannot both
  // pass the count check and land over the cap.
  const created = await withPlanLock(session.distributorId, async () => {
    const limit = await shopLimitGate(session.distributorId);
    const bk = await bookkeepingGate(session.distributorId);
    if (!bk.ok) return { ok: false as const, limit: bk };
    if (!limit.ok) return { ok: false as const, limit };
    // Exact duplicate (same name + same phone) in this workspace is
    // refused (v0.23.8): two identical rows are indistinguishable in
    // every picker. Same phone, different name stays a warning.
    const dup = await findDuplicateShop(session.distributorId, name, String(body?.phone ?? ""));
    if (dup) return { ok: false as const, limit: { ok: false, status: 409, error: `You already have a shop called "${dup.name}" with this phone number. Open that shop instead of adding it again — if this is a different shop, give it a different name or number.` } };
    const id = await createShop(name, String(body?.phone ?? ""), weeklyCap, session.distributorId, address);
    return { ok: true as const, id };
  });
  if (!created.ok) {
    return NextResponse.json({ error: created.limit.error }, { status: created.limit.status });
  }
  const id = created.id;
  const warnings: string[] = [];
  // The shop is saved by now: a route that fails must not read as "not added",
  // or a second try would make a second shop.
  if (routeId) try { await assignShopsToRoute(session.distributorId, routeId, [id], session.id); }
  catch (e) { console.error("route for new shop failed:", e instanceof Error ? e.message : "unknown"); warnings.push("It was not put on the route. Set it on the Routes page."); }
  await recordFunnelEventSafe(session.distributorId, "first_shop");
  // Warn at creation for an unusable phone (v0.14.0, Batch 3, audit
  // J-P1-14): the failure used to surface only at call time,
  // mid-queue. Never block creation — a shop with no phone is
  // legitimate. The stored value is the canonical form, so the check
  // runs on what is actually saved.
  const stored = canonicaliseBDPhone(String(body?.phone ?? ""));
  if (await hasShopWithPhone(stored, id, session.distributorId)) warnings.push(DUPLICATE_PHONE_WARNING);
  if (!isUsableBDPhone(stored)) warnings.push(PHONE_WARNING);
  return NextResponse.json(
    { id, warning: warnings.length ? warnings.join(" ") : null, warnings },
    { status: 201 }
  );
}

export async function PATCH(req:Request) {
  const owner=await requireAdminUser(req);
  if(owner instanceof Response) return owner;
  const csrf=requireCsrf(req);
  if(csrf) return csrf;
  const body=await req.json().catch(()=>null);
  const shopId=positiveInt(body?.shopId) ?? 0, phone=canonicaliseBDPhone(String(body?.phone??""));
  const reason=String(body?.reason??"").trim();
  if(!Number.isSafeInteger(shopId)||!isUsableBDPhone(phone)||typeof body?.previousPhone!=="string"||reason.length<4||reason.length>500)
    return NextResponse.json({error:"Choose a relationship, enter a valid phone and explain the correction"},{status:400});
  const result=await withTx(async c=>{
    const shop=(await c.query("SELECT phone FROM shops WHERE id=$1 AND distributor_id=$2 FOR NO KEY UPDATE",[shopId,owner.distributorId])).rows[0];
    if(!shop)return {status:404,error:"Relationship unavailable"};
    if(shop.phone===phone)return {status:200};
    if(shop.phone!==body.previousPhone)return {status:409,error:"Contact changed. Reload the relationship before correcting it."};
    await c.query("UPDATE shops SET phone=$1 WHERE id=$2",[phone,shopId]);
    await c.query("INSERT INTO contact_corrections(shop_id,owner_id,reason) VALUES($1,$2,$3)",[shopId,owner.id,reason]);
    return {status:200};
  });
  return NextResponse.json(result,{status:result.status});
}
