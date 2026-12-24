import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { getUserById, getWorkspace } from "@/lib/db";
import { requireAdminUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { mintPasswordReset, resetRefusal } from "@/lib/password-reset";

export const runtime = "nodejs";

// Owner only: a link that lets one team member choose a new password.
// Another business's account answers 404, the same as a missing one.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await requireAdminUser(req);
  if (me instanceof Response) return me;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const id = positiveInt((await params).id) ?? 0;
  const user = Number.isInteger(id) && id > 0 ? await getUserById(id) : null;
  if (!user || (user.distributor_id ?? 1) !== me.distributorId) return NextResponse.json({ error: "user not found" }, { status: 404 });
  const no = resetRefusal(me, user, (await getWorkspace(me.distributorId))?.owner_mobile ?? null);
  if (no) return NextResponse.json({ error: no }, { status: 403 });
  const { token, expiresAt } = await mintPasswordReset({ userId: user.id, createdBy: me.id });
  return NextResponse.json({ path: `/reset?token=${token}`, expiresAt }, { status: 201 });
}
