// Staff invite links (v0.21.0, self-serve registration).
//
// The workspace owner invites staff by mobile number and shares a
// single-use expiring link. Same security shape as the retailer
// links (lib/retailer-links.ts): the token is random, only its
// SHA-256 is stored, opening the link (GET) only peeks — previews
// and scanners must not burn the invite — and the accept POST
// consumes it exactly once, in the same transaction that creates
// the account (acceptStaffInvite in lib/db.ts). The invitee lands
// in the inviting workspace only; the link carries no other
// tenant's data and the peek reveals only the business name and
// the invited mobile number.

import { createHash, randomBytes } from "node:crypto";
import {
  createStaffInvite,
  getStaffInviteByTokenHash,
  getWorkspace,
  type StaffInviteRow,
} from "./db.ts";

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Mint an invite for a workspace. Returns the raw token (shown to
 *  the owner once, inside the link they share) plus its expiry.
 *  ttlMs is exposed so tests can mint an already-expired invite. */
export async function mintStaffInvite(input: {
  distributorId: number;
  mobile: string;
  role: string;
  createdBy: number;
  ttlMs?: number;
}): Promise<{ id: number; token: string; expiresAt: string }> {
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + (input.ttlMs ?? INVITE_TTL_MS)).toISOString();
  const id = await createStaffInvite({
    distributorId: input.distributorId,
    mobile: input.mobile,
    role: input.role,
    tokenHash: hashInviteToken(token),
    expiresAt,
    createdBy: input.createdBy,
  });
  return { id, token, expiresAt };
}

export interface InvitePeek {
  invite: StaffInviteRow;
  businessName: string;
}

/** Check an invite token WITHOUT consuming it. Returns the invite
 *  plus the workspace's business name, or null when the token is
 *  malformed, unknown, used, revoked or expired — one generic
 *  answer, so the link cannot be used to probe workspaces. */
export async function peekStaffInvite(token: string): Promise<InvitePeek | null> {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const invite = await getStaffInviteByTokenHash(hashInviteToken(token));
  if (!invite || invite.used_at !== null) return null;
  if (new Date(invite.expires_at).getTime() <= Date.now()) return null;
  const workspace = await getWorkspace(invite.distributor_id);
  if (!workspace) return null;
  return { invite, businessName: workspace.name };
}

/** The invite as the owner's list may see it — never the token hash. */
export function toPublicInvite(invite: StaffInviteRow): {
  id: number;
  mobile: string;
  role: string;
  status: "pending" | "used" | "expired";
  expiresAt: string;
  createdAt: string;
} {
  const status =
    invite.used_at !== null
      ? "used"
      : new Date(invite.expires_at).getTime() <= Date.now()
        ? "expired"
        : "pending";
  return {
    id: invite.id,
    mobile: invite.mobile,
    role: invite.role,
    status,
    expiresAt: invite.expires_at,
    createdAt: invite.created_at,
  };
}
