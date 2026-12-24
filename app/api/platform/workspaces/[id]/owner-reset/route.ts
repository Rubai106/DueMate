import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { getUserByUsername, getWorkspace } from "@/lib/db";
import { requirePlatformAdminUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { mintPasswordReset, resetRefusal } from "@/lib/password-reset";

export const runtime = "nodejs";

// DueMate support only: a new-password link for a business owner who is
// locked out. POST { note } — how support made sure it is really the owner,
// kept with the link.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await requirePlatformAdminUser(req);
  if (me instanceof Response) return me;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const id = positiveInt((await params).id) ?? 0, note = String((await req.json().catch(() => null))?.note ?? "").trim();
  if (note.length < 5 || note.length > 300) return NextResponse.json({ error: "say how you checked it is really the owner (5–300 characters)" }, { status: 400 });
  const ws = Number.isInteger(id) && id > 0 ? await getWorkspace(id) : null;
  if (!ws) return NextResponse.json({ error: "workspace not found" }, { status: 404 });
  const owner = ws.owner_mobile ? await getUserByUsername(ws.owner_mobile) : null;
  if (!owner || owner.distributor_id !== id) return NextResponse.json({ error: "this workspace has no owner account to reset" }, { status: 409 });
  const no = resetRefusal(me, owner, ws.owner_mobile);
  if (no) return NextResponse.json({ error: no }, { status: 403 });
  const { token, expiresAt } = await mintPasswordReset({ userId: owner.id, createdBy: me.id, note });
  return NextResponse.json({ path: `/reset?token=${token}`, expiresAt }, { status: 201 });
}
