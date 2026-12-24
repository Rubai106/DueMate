"use client";
import { useRouter } from "next/navigation";
import { useTransition, type ReactNode } from "react";

/** A filter form that answers in place: choosing from a list applies at once,
 *  typing applies on Enter or the button. Without scripts it is a plain GET. */
export default function FilterForm({ label, children }: { label: string; children: ReactNode }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const go = (form: HTMLFormElement) => {
    const u = new URLSearchParams();
    for (const [k, v] of new FormData(form)) if (typeof v === "string" && v.trim()) u.set(k, v.trim());
    start(() => router.push(`${location.pathname}?${u}`, { scroll: false }));
  };
  return (
    <form method="get" aria-label={label} aria-busy={busy} className={`transition-opacity ${busy ? "opacity-60" : ""}`}
      onSubmit={(e) => { e.preventDefault(); go(e.currentTarget); }}
      onChange={(e) => { if (e.target instanceof HTMLSelectElement) go(e.currentTarget); }}>{children}</form>
  );
}
