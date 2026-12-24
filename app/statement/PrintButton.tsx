"use client";
import { goldBtn } from "@/lib/ui";

export default function PrintButton({ label, short }: { label: string; short: string }) {
  return <button type="button" onClick={() => window.print()} aria-label={label} className={`${goldBtn} min-h-11`}><span className="max-sm:hidden">{label}</span><span className="sm:hidden">{short}</span></button>;
}
