// v0.28.0 — the frame for sign-in, sign-up and invites: the form on the left,
// a short quiet panel on the right. On phones the form comes first and the
// panel follows it, so the action is never pushed down by explanation.
import type { ReactNode } from "react";
import Wordmark from "@/app/Wordmark";

export { default as MoneyStates } from "./MoneyStates";

export default function AuthShell({ title, sub, children, aside, formOnly = false }: { title: ReactNode; sub?: ReactNode; children: ReactNode; aside: ReactNode; /** People come here every day: on a phone, the form and nothing else. */ formOnly?: boolean }) {
  return (
    <main className="grid min-h-screen bg-surface font-body text-ink lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <div className="flex flex-col px-5 py-6 sm:px-10 lg:min-h-screen">
        <div><Wordmark size="md" /></div>
        <div className="mx-auto flex w-full max-w-[26rem] flex-1 flex-col justify-center py-10">
          <h1 className="text-[2.1rem] font-extrabold leading-tight tracking-[-0.02em]">{title}</h1>
          {sub && <p className="mt-2 text-[0.95rem] leading-relaxed text-muted">{sub}</p>}
          <div className="mt-7">{children}</div>
        </div>
      </div>
      <aside className={`${formOnly ? "hidden lg:flex" : "flex"} items-center bg-accent-deep px-5 py-12 text-white sm:px-10 lg:px-16`}>
        <div className="mx-auto w-full max-w-[26rem] lg:mx-0">{aside}</div>
      </aside>
    </main>
  );
}

/** The result of a submit, next to the button and announced. */
export function FormMessage({ msg }: { msg: string | null }) {
  const bad = msg?.startsWith("✕");
  return (
    <div role={bad ? "alert" : "status"} className={msg ? `rounded-lg border px-3.5 py-2.5 text-sm leading-relaxed ${bad ? "border-[#f0c1ba] bg-[#fdf1ef] text-[#7c1f15]" : "border-[#bcdcc4] bg-[#eef7f0] text-[#1d5b2c]"}` : ""}>
      {msg?.replace(/^[✕✓]\s*/, "").replace(/^./, (c) => c.toUpperCase())}
    </div>
  );
}
