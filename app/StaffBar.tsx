"use client";
import { useEffect, useState } from "react";

interface Me {
  loggedIn: boolean;
  username?: string;
  role?: string;
  mustChangePassword?: boolean;
}

// Small staff strip for the top of the home page: a sign-in link when
// signed out, the signed-in name + sign-out + admin link when signed in.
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

  if (me === null) return <div className="h-6" />;

  return (
    <div className="flex justify-end pt-4 text-xs text-white/60">
      {me.loggedIn ? (
        <span className="flex min-w-0 flex-wrap items-center justify-end gap-3">
          <span>
            Signed in as <b className="text-white/85">{me.username}</b> ({me.role})
            {me.mustChangePassword ? " — change your password to unlock staff features" : ""}
          </span>
          {me.role === "admin" && (
            <a href="/admin" className="text-gold underline">Staff admin</a>
          )}
          {me.mustChangePassword ? (
            <a href="/login" className="text-gold underline">Change password</a>
          ) : null}
          <button onClick={logout} className="rounded-lg border border-white/20 px-3 py-1 font-semibold text-white/80 transition-colors hover:border-gold hover:text-white">
            Sign out
          </button>
        </span>
      ) : (
        <a href="/login" className="text-gold underline">Staff sign in →</a>
      )}
    </div>
  );
}
