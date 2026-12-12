import { cookies } from "next/headers";
import { getMePayload } from "@/lib/auth";

// v0.11.16, tenant isolation (review P0): the signed-in staff user's
// distributor, read from the session cookie the same way the dashboard
// layout does. When there is no usable session this returns -1, which
// matches no distributor — so a page that renders without one loads no
// rows instead of another distributor's. Pages pass the result to the
// scoped list* calls in lib/db.ts; they change no presentation, only
// which rows load.
//
// v0.22.0 (security): Next.js renders a layout and its page IN PARALLEL,
// so the layout's redirect does not stop the page from loading data — the
// page's payload was streamed in the body of the 307. A session that the
// layout sends away (no session, must-change-password, or an SR account,
// which belongs in /sr) therefore gets NO tenant here, and every page
// loads nothing. Every dashboard page must read its tenant through this
// module (pinned by tests/sr-dashboard-leak-0220.test.ts).
export async function dashboardSession() {
  const me = await getMePayload(new Request("http://localhost/", { headers: { cookie: (await cookies()).toString() } }));
  const allowed = me.loggedIn && !me.mustChangePassword && me.role !== "sr";
  return {
    me,
    allowed,
    distributorId: allowed ? (me.distributorId ?? 1) : -1,
    role: allowed ? String(me.role ?? "") : "",
    username: allowed ? String(me.username ?? "") : "",
  };
}

export async function dashboardDistributorId(): Promise<number> {
  return (await dashboardSession()).distributorId;
}
