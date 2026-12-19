import { redirect } from "next/navigation";

// v0.25.0 — the Ledger became Retailers (/dashboard/retailers): one row per
// retailer with the same money definitions as Today and the profile. Old
// links and bookmarks keep working, search included.
export default async function LedgerRedirect({ searchParams }: { searchParams?: Promise<{ q?: string }> }) {
  const q = String((await searchParams)?.q ?? "").trim().slice(0, 80);
  redirect(q ? `/dashboard/retailers?q=${encodeURIComponent(q)}` : "/dashboard/retailers");
}
