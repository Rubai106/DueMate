// v0.28.0 — the frame for sign-in, sign-up and invites: the form on the left,
// a short quiet panel on the right. On phones the form comes first and the
// panel follows it, so the action is never pushed down by explanation.
import type { ReactNode } from "react";
import Wordmark from "@/app/Wordmark";

export default function AuthShell({ title, sub, children, aside }: { title: ReactNode; sub?: ReactNode; children: ReactNode; aside: ReactNode }) {
  return (
    <main className="grid min-h-screen bg-surface font-body text-ink lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <div className="flex flex-col px-5 py-6 sm:px-10 lg:min-h-screen">
        <div><Wordmark size="md" /></div>
        <div className="mx-auto flex w-full max-w-[26rem] flex-1 flex-col justify-center py-10">
          <h1 className="text-[1.9rem] font-extrabold leading-tight tracking-[-0.02em]">{title}</h1>
          {sub && <p className="mt-2 text-[0.95rem] leading-relaxed text-muted">{sub}</p>}
          <div className="mt-7">{children}</div>
        </div>
      </div>
      <aside className="flex items-center border-t border-hairline bg-paper px-5 py-10 sm:px-10 lg:border-l lg:border-t-0 lg:px-14">
        <div className="mx-auto w-full max-w-[26rem] lg:mx-0">{aside}</div>
      </aside>
    </main>
  );
}

/** Why the ledger can be trusted, in four rows. */
export function MoneyStates() {
  return (
    <>
      <h2 className="text-[1.35rem] font-extrabold leading-snug tracking-[-0.02em]">A promise is not a payment.</h2>
      <p className="mt-2 text-[0.95rem] leading-relaxed text-muted">DueMate keeps four states apart. Only the last one lowers what a retailer owes.</p>
      <ol className="mt-6 divide-y divide-hairline border-y border-hairline">
        {[["Proposed", "Waiting for the retailer"], ["Confirmed", "The retailer agreed — still not money"], ["Reported cash", "Waiting for the owner to verify"], ["Verified", "The balance goes down"]].map(([k, v], i) => (
          <li key={k} className="grid grid-cols-[1.5rem_8rem_minmax(0,1fr)] items-baseline gap-x-2 py-3 text-sm">
            <span className="font-bold text-accent">{i + 1}</span><b className="font-semibold">{k}</b><span className="text-muted">{v}</span>
          </li>
        ))}
      </ol>
    </>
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
