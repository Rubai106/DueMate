// Workspace roles and what each may do (v0.22.0). One place, so routes and
// pages ask the same question the same way. Server-side only decisions:
// every route re-checks with these functions; the UI only hides buttons.
//
//   admin       owner: everything in the workspace, including approvals,
//               staff, routes, credit-limit and payment confirmation.
//   accountant  imports, payment reporting, credit notes (approval only if
//               the workspace's policy is 'owner_or_accountant'), disputes,
//               exports. Never approves their own credit note.
//   staff       the general staff role from earlier releases (unchanged).
//   sr          assigned routes only, through /api/sr/* (lib/auth.ts).
export type Role = "admin" | "accountant" | "staff" | "sr";
export const ROLES: Role[] = ["admin", "accountant", "staff", "sr"];
export type AdjustmentPolicy = "owner_only" | "owner_or_accountant";

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as string[]).includes(value);
}

export const ROLE_LABEL: Record<Role, string> = {
  admin: "Owner",
  accountant: "Accountant",
  staff: "Staff",
  sr: "SR (field)",
};

export function canPrepareAdjustment(role: string): boolean {
  return role === "admin" || role === "accountant" || role === "staff";
}

export function canApproveAdjustment(role: string, policy: AdjustmentPolicy): boolean {
  return role === "admin" || (role === "accountant" && policy === "owner_or_accountant");
}

/** Owner-only surfaces (Settings · Plan/Impact/Partner API, team). */
export function isOwner(role: string): boolean {
  return role === "admin";
}

/** Office reports (Money · ageing/close-out/balance explanation):
 *  owner and accountant, per the nav matrix in lib/nav.ts. Hiding the
 *  nav entry is not enforcement — pages and APIs check this server-side. */
export function canViewOfficeReports(role: string): boolean {
  return role === "admin" || role === "accountant";
}

export function canExport(role: string): boolean {
  return role === "admin" || role === "accountant";
}

export function canImport(role: string): boolean {
  return role === "admin" || role === "accountant" || role === "staff";
}

export function canReviewFieldVisits(role: string): boolean {
  return role === "admin" || role === "accountant";
}

/** API paths an SR may call. Everything else under /api that uses a staff
 *  guard answers 403 for an SR (enforced in lib/auth.ts). */
export function srMayCall(pathname: string): boolean {
  return pathname.startsWith("/api/sr/") || pathname.startsWith("/api/auth/");
}
