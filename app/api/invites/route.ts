import { positiveInt } from "@/lib/api-helpers";
import { isRole } from "@/lib/roles";
import { NextResponse } from "next/server";
import { getUserByUsername, listStaffInvites, revokeStaffInvite } from "@/lib/db";
import { requireAdminUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { canonicaliseBDPhone, isUsableBDPhone } from "@/lib/phones";
import { mintStaffInvite, toPublicInvite } from "@/lib/invites";
import { staffLimitGate } from "@/lib/workspace";
import { withPlanLock } from "@/lib/plan-locks";

export const runtime = "nodejs";

// Staff invites (v0.21.0): the workspace owner (admin of their own
// distributor) invites staff by mobile number and shares the
// single-use link. Tenant isolation matches /api/users: an admin
// lists, creates and revokes invites in their OWN workspace only.
// The raw token is returned once, inside invitePath — only its hash
// is stored, so it can never be read back.
export async function GET(req: Request) {
  const session = await requireAdminUser(req);
  if (session instanceof Response) return session;
  const invites = await listStaffInvites(session.distributorId);
  return NextResponse.json({ invites: invites.map(toPublicInvite) });
}

export async function POST(req: Request) {
  const session = await requireAdminUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const mobile = canonicaliseBDPhone(String(body?.mobile ?? ""));
  const role = String(body?.role ?? "staff");
  if (!isUsableBDPhone(mobile)) {
    return NextResponse.json(
      { error: "enter a valid Bangladeshi mobile number, like 01712345678" },
      { status: 400 }
    );
  }
  if (!isRole(role)) {
    return NextResponse.json({ error: "role must be admin (owner), accountant, staff or sr" }, { status: 400 });
  }
  // v0.21.2 (final audit B10): only say so when the number is already a
  // member of THIS workspace. Whether it has an account in another
  // workspace is not this owner's business (it was an open enumeration
  // oracle for any free signup); the invitee learns it on acceptance.
  // Member check + gate + mint under the per-workspace plan lock
  // (lib/plan-locks.ts) so concurrent invites cannot both pass the
  // staff count check and hold more seats than the cap allows.
  const created = await withPlanLock(session.distributorId, async () => {
    const existing = await getUserByUsername(mobile);
    if (existing && (existing.distributor_id ?? 1) === session.distributorId) {
      return { ok: false as const, member: true as const };
    }
    // Plan staff cap, counting pending invites as held seats.
    const staffLimit = await staffLimitGate(session.distributorId, { countPendingInvites: true });
    if (!staffLimit.ok) return { ok: false as const, staffLimit };
    const invite = await mintStaffInvite({
      distributorId: session.distributorId,
      mobile,
      role,
      createdBy: session.id,
    });
    return { ok: true as const, invite };
  });
  if (!created.ok && "member" in created) {
    return NextResponse.json(
      { error: "this mobile number is already a member of your workspace" },
      { status: 409 }
    );
  }
  if (!created.ok) {
    return NextResponse.json({ error: created.staffLimit.error }, { status: created.staffLimit.status });
  }
  const invite = created.invite;
  return NextResponse.json(
    {
      id: invite.id,
      mobile,
      role,
      expiresAt: invite.expiresAt,
      invitePath: `/invite?token=${invite.token}`,
    },
    { status: 201 }
  );
}

// Revoke a pending invite in the owner's own workspace. Another
// workspace's invite answers 404, the same as a missing one.
export async function DELETE(req: Request) {
  const session = await requireAdminUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const id = positiveInt(new URL(req.url).searchParams.get("id")) ?? 0;
  if (!id) return NextResponse.json({ error: "invite id is required" }, { status: 400 });
  const revoked = await revokeStaffInvite(id, session.distributorId);
  if (!revoked) {
    return NextResponse.json({ error: "invite not found or already used" }, { status: 404 });
  }
  return NextResponse.json({ revoked: true });
}
