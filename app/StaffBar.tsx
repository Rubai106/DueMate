"use client";
import { useEffect, useState } from "react";
import { csrfHeaders } from "@/lib/csrf-client";
import { ghostBtn as sharedGhost, displayUsername } from "@/lib/ui";
const barBtn = sharedGhost + " inline-flex min-h-11 items-center";

interface Me {
 loggedIn: boolean;
 username?: string;
 role?: string;
 mustChangePassword?: boolean;
}

// Staff strip for the top of the home page: a sign-in button when signed
// out; when signed in, the signed-in identity as a prominent pill button
// (admins: links to /admin), a Staff admin button, and Sign out.
// The server passes the session it already read (initialMe) so the
// strip renders correctly on first paint; the browser re-checks /me
// on mount to stay fresh after client-side navigation.
export default function StaffBar({ initialMe }: { initialMe?: Me | null }) {
 const [me, setMe] = useState<Me | null>(initialMe ?? null);

 useEffect(() => {
 fetch("/api/auth/me")
 .then((r) => r.json())
 .then((d) => setMe(d))
 .catch(() => setMe({ loggedIn: false }));
 }, []);

 async function logout() {
 await fetch("/api/auth/logout", { headers: csrfHeaders(), method: "POST" }).catch(() => {});
 setMe({ loggedIn: false });
 }

 if (me === null) return <div className="h-10" />;

 const ROLE: Record<string, string> = { admin: "Owner", accountant: "Accountant", staff: "Staff", sr: "SR" };

 // v0.25.0: identity as plain text; Team settings live in Settings, not
 // a button in every header. Sign out returns to the sign-in page.
 return (
 <div className="flex min-w-0 max-w-full justify-end">
 {me.loggedIn ? (
 <span className="flex w-full min-w-0 max-w-full flex-wrap items-center gap-3 text-sm sm:w-auto sm:justify-end">
 {me.mustChangePassword ? (
 <span className="text-[#7a5500]">Change your password to unlock staff features</span>
 ) : null}
 <span aria-hidden="true" className="hidden h-8 w-8 shrink-0 min-[901px]:grid place-items-center rounded-full bg-accent-soft text-xs font-bold uppercase text-accent">{displayUsername(me.username ?? "").slice(0, 1)}</span>
 <span className="relative -ml-1.5 min-w-0 flex-1 truncate text-vault-muted sm:flex-none">
 <b className="font-semibold text-vault-ink">{displayUsername(me.username ?? "")}</b><span className="max-sm:sr-only"> · {ROLE[me.role ?? ""] ?? me.role}</span>
 </span>
 {me.mustChangePassword ? (
 <a href="/login" className={barBtn}>Change password</a>
 ) : null}
 <button onClick={async () => { await logout(); window.location.href = "/login"; }} className={barBtn}>
 Sign out
 </button>
 </span>
 ) : (
 <a href="/login" className={barBtn}>
 Staff sign in →
 </a>
 )}
 </div>
 );
}
