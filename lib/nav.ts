// v0.25.0 — one navigation model for the whole dashboard.
//
// Six destinations, each a group of related pages. The sidebar shows the
// groups; a page inside a group shows the group's pages as tabs. Roles see
// only the pages that are useful to them. This is convenience, not
// security: every page and API route still checks the role on the server.
//
// Removed from the primary navigation (still reachable, see docs):
//   Evidence Timeline → Money · Balance explanation
//   Impact, Business, Partner API → Settings
//   Getting Started → Settings · Setup (shown on Today until done; /dashboard/onboarding redirects)
//   Ledger → Retailers (/dashboard/ledger redirects)
//   Staff admin (/admin) → Settings · Team (/admin redirects)

export type NavRole = "admin" | "accountant" | "staff";

export interface NavPage {
  href: string;
  label: string;
  roles?: NavRole[]; // undefined = every dashboard role
  /** Other paths that belong to this page (detail pages, old URLs). */
  match?: string[];
}

export interface NavGroup {
  key: string;
  label: string;
  /** The same word in Bangla, shown beside the English one. */
  bn: string;
  href: string;
  pages: NavPage[];
  countKey?: "due" | "shops" | "disputes";
}

const OFFICE: NavRole[] = ["admin", "accountant"];
const OWNER: NavRole[] = ["admin"];

export const NAV_GROUPS: NavGroup[] = [
  { key: "today", label: "Today", bn: "আজ", href: "/dashboard", pages: [
    { href: "/dashboard", label: "Today" },
  ] },
  { key: "retailers", label: "Retailers", bn: "দোকান", href: "/dashboard/retailers", countKey: "shops", pages: [
    { href: "/dashboard/retailers", label: "All retailers", match: ["/dashboard/shops/", "/dashboard/ledger"] },
    { href: "/dashboard/add-records", label: "Add or import" },
  ] },
  { key: "follow-up", label: "Follow-up", bn: "তাগাদা", href: "/dashboard/queue", countKey: "due", pages: [
    { href: "/dashboard/queue", label: "Who to contact", match: ["/dashboard/follow-up/"] },
    { href: "/dashboard/calls", label: "Call history" },
    { href: "/dashboard/routes", label: "Routes & visits" },
    { href: "/dashboard/practice", label: "Practice" },
  ] },
  { key: "agreements", label: "Agreements", bn: "ওয়াদা", href: "/dashboard/promises", countKey: "disputes", pages: [
    { href: "/dashboard/promises", label: "Promises to pay" },
    { href: "/dashboard/disputes", label: "Problems with bills" },
  ] },
  { key: "money", label: "Money", bn: "টাকা", href: "/dashboard/settlement", pages: [
    { href: "/dashboard/settlement", label: "Payments" },
    { href: "/dashboard/adjustments", label: "Credit notes" },
    { href: "/dashboard/ageing", label: "Late bills", roles: OFFICE },
    { href: "/dashboard/close-out", label: "Daily totals & export", roles: OFFICE },
    { href: "/dashboard/evidence", label: "History of a bill", roles: OFFICE },
  ] },
  { key: "settings", label: "Settings", bn: "সেটিংস", href: "/dashboard/settings", pages: [
    { href: "/dashboard/settings", label: "Business setup", roles: OWNER, match: ["/dashboard/onboarding"] },
    { href: "/dashboard/team", label: "Team", roles: OWNER },
    { href: "/dashboard/business", label: "Plan", roles: OWNER },
    { href: "/dashboard/impact", label: "Impact", roles: OWNER },
    { href: "/dashboard/partner", label: "Partner API", roles: OWNER },
  ] },
];

const asRole = (role: string): NavRole => (role === "admin" || role === "accountant" ? role : "staff");

export function pagesFor(group: NavGroup, role: string): NavPage[] {
  const r = asRole(role);
  return group.pages.filter((p) => !p.roles || p.roles.includes(r));
}

/** The groups a role sees: a group with no visible page is hidden. */
export function navFor(role: string): (NavGroup & { visible: NavPage[] })[] {
  return NAV_GROUPS.map((g) => ({ ...g, visible: pagesFor(g, role) }))
    .filter((g) => g.visible.length > 0)
    .map((g) => ({ ...g, href: g.visible[0].href }));
}

function pageMatches(p: NavPage, pathname: string): boolean {
  if (pathname === p.href) return true;
  return (p.match ?? []).some((m) => (m.endsWith("/") ? pathname.startsWith(m) : pathname === m));
}

/** The group and page for a path; Today matches only exactly. */
export function activeFor(pathname: string): { group: NavGroup; page: NavPage } | null {
  for (const g of NAV_GROUPS) for (const p of g.pages) if (pageMatches(p, pathname)) return { group: g, page: p };
  return null;
}
