"use client";
import { useEffect, useState } from "react";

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
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    setMe({ loggedIn: false });
  }

  if (me === null) return <div className="h-10" />;

  const ghostBtn =
    "rounded-full border border-white/20 px-4 py-2 text-sm font-semibold text-white/80 transition-colors hover:border-gold hover:text-white";

  // Identity pill contents: avatar initial, name, role chip.
  const identity = (
    <>
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-gold text-sm font-bold text-[#231600]">
        {(me.username ?? "?").slice(0, 1).toUpperCase()}
      </span>
      <span className="min-w-0 truncate text-white/70">
        Signed in as <b className="text-white">{me.username}</b>
      </span>
      <span
        className={
          me.role === "admin"
            ? "shrink-0 rounded-full bg-gold px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#231600]"
            : "shrink-0 rounded-full border border-white/30 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white/70"
        }
      >
        {me.role}
      </span>
    </>
  );
  const pillCls =
    "flex min-w-0 items-center gap-2.5 rounded-full border border-gold/50 bg-gold/10 py-1.5 pl-1.5 pr-4 text-sm";

  return (
    <div className="flex justify-end pt-4">
      {me.loggedIn ? (
        <span className="flex min-w-0 flex-wrap items-center justify-end gap-2.5">
          {me.mustChangePassword ? (
            <span className="text-sm text-amber-200">Change your password to unlock staff features</span>
          ) : null}
          {me.role === "admin" ? (
            <a href="/admin" title="Staff admin" className={pillCls + " transition-colors hover:border-gold hover:bg-gold/20"}>
              {identity}
            </a>
          ) : (
            <span className={pillCls}>{identity}</span>
          )}
          {me.role === "admin" && (
            <a href="/admin" className="rounded-full bg-gold px-4 py-2 text-sm font-bold text-[#231600] transition-colors hover:bg-gold-soft">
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
