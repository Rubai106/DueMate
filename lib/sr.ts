// SR (field representative) request guard (v0.22.0). Every /api/sr/* route
// resolves the session, insists on the SR role and loads the SR's shop
// scope (shops on routes assigned to them) from the database on every
// request — a shop moved off the route is out of scope immediately.
import { NextResponse } from "next/server";
import { requireStaffUser, type SessionUser } from "./auth.ts";
import { srShopIds } from "./db.ts";

export async function requireSr(req: Request): Promise<{ session: SessionUser; shopIds: Set<number> } | Response> {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  if (session.role !== "sr") return NextResponse.json({ error: "this is the SR field workspace — SR accounts only" }, { status: 403 });
  return { session, shopIds: new Set(await srShopIds(session.distributorId, session.id)) };
}

/** Same answer for a shop that does not exist and one on another route, so
 *  an SR cannot probe other routes' shop ids. */
export const notYourShop = () => NextResponse.json({ error: "shop not found on your routes" }, { status: 404 });
