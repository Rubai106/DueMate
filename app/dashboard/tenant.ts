import { cookies } from "next/headers";
import { getMePayload } from "@/lib/auth";

// v0.11.16, tenant isolation (review P0): the signed-in staff user's
// distributor, read from the session cookie the same way the dashboard
// layout does. The layout already redirects anyone without a session
// to /login before a page renders; when there is no session at all
// this returns -1, which matches no distributor — so a page that ever
// rendered without one would load no rows instead of another
// distributor's. Pages pass the result to the scoped list* calls in
// lib/db.ts; they change no presentation, only which rows load.
export async function dashboardDistributorId(): Promise<number> {
  const me = await getMePayload(
    new Request("http://localhost/", {
      headers: { cookie: (await cookies()).toString() },
    })
  );
  return me.loggedIn ? (me.distributorId ?? 1) : -1;
}
