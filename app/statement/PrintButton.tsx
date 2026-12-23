"use client";
import { goldBtn } from "@/lib/ui";

export default function PrintButton({ label }: { label: string }) {
  return <button type="button" onClick={() => window.print()} className={`${goldBtn} min-h-11`}>{label}</button>;
}
