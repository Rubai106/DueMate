// v0.27.0 — one wordmark for every standalone page (sign-in, register,
// invite, receipts, legal, 404, SR): the "D" mark plus Due·Mate, so the
// public pages and the dashboard sidebar carry the same identity.
export default function Wordmark({ size = "lg", href = "/", dark = false }: { size?: "md" | "lg"; href?: string | null; dark?: boolean }) {
  const body = (
    <>
      <span aria-hidden="true" className={`grid place-items-center rounded-lg font-extrabold ${dark ? "bg-accent-sun text-accent-deep" : "bg-accent text-white"} ${size === "lg" ? "h-8 w-8 text-base" : "h-7 w-7 text-[0.9rem]"}`}>D</span>
      <span>Due<span className={dark ? "text-accent-sun" : "text-accent"}>Mate</span></span>
    </>
  );
  const cls = `inline-flex items-center gap-2 font-extrabold tracking-[-0.02em] ${dark ? "text-white" : "text-ink"} ${size === "lg" ? "text-[1.6rem]" : "text-[1.2rem]"}`;
  return href ? <a href={href} className={cls}>{body}</a> : <span className={cls}>{body}</span>;
}
