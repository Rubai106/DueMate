"use client";
import { useEffect, useState } from "react";
import { csrfHeaders } from "@/lib/csrf-client";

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

 const ghostBtn =
 "rounded-full border border-[rgba(169,178,204,0.28)] px-4 py-2 text-sm font-semibold text-vault-ink/80 transition-colors hover:border-vault-gold hover:text-vault-ink";

 // Identity pill contents: avatar initial, name, role chip.
 const identity = (
 <>
 <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-vault-gold text-sm font-bold text-[#231600]">
 {(me.username ?? "?").slice(0, 1).toUpperCase()}
 </span>
 <span className="min-w-0 truncate text-vault-ink/70">
 Signed in as{" "}<b className="text-vault-ink">{me.username}</b>
 </span>
 <span
 className={
 me.role === "admin"
 ? "shrink-0 rounded-full bg-vault-gold px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#231600]"
 : "shrink-0 rounded-full border border-[rgba(169,178,204,0.4)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-vault-ink/70"
 }
 >
 {me.role}
 </span>
 </>
 );
 const pillCls =
 "flex min-w-0 max-w-full items-center gap-2.5 rounded-full border border-vault-gold/50 bg-vault-gold/10 py-1.5 pl-1.5 pr-4 text-sm";

 return (
 <div className="flex min-w-0 max-w-full justify-end">
 {me.loggedIn ? (
 <span className="flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2.5">
 {me.mustChangePassword ? (
 <span className="text-sm text-amber-200">Change your password to unlock staff features</span>
 ) : null}
 {me.role === "admin" ? (
 <a href="/admin" title="Staff admin" className={pillCls + " transition-colors hover:border-vault-gold hover:bg-vault-gold/20"}>
 {identity}
 </a>
 ) : (
 <span className={pillCls}>{identity}</span>
 )}
 {me.role === "admin" && (
 <a href="/admin" className="rounded-full bg-vault-gold px-4 py-2 text-sm font-bold text-[#231600] transition-colors hover:bg-vault-goldsoft">
 Staff admin
 </a>
 )}
 {me.mustChangePassword ? (
 <a href="/login" className={ghostBtn}>Change password</a>
 ) : null}
 <button onClick={logout} className={ghostBtn}>
 Sign out
 </button>
 </span>
 ) : (
 <a href="/login" className={ghostBtn}>
 Staff sign in →
 </a>
 )}
 </div>
 );
}
