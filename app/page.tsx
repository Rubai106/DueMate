import type { Metadata } from "next";
import { getDemoHeroReceipt } from "@/lib/db";
import { supportContact } from "@/lib/support";
import Landing, { type HeroReceipt } from "./Landing";

export const metadata: Metadata = {
  title: "DueMate — Know who owes you, and what has really been paid",
  description:
    "Credit and collections for distributors in Bangladesh. Check the bill, agree a date, and track each payment.",
};

// v0.12.1, post-§16 owner-approved batch (audit J-P2-01): the hero
// states the proposition in one sentence, and the artefact below it is
// a REAL record from the database — the latest receipt on the demo
// seed — never a made-up number. The page is force-dynamic so the
// artefact is read fresh per request (and hidden entirely on any
// non-demo database, so no real retailer's record ever appears on the
// public landing). A failed read renders no artefact, never a crash.
export const dynamic = "force-dynamic";

export default async function LandingPage({ searchParams }: { searchParams?: Promise<{ lang?: string }> }) {
  const lang = (await searchParams)?.lang === "bn" ? "bn" as const : "en" as const;
  let heroReceipt: HeroReceipt | null = null;
  try {
    const r = await getDemoHeroReceipt();
    // Only what the page shows goes to the browser.
    if (r) heroReceipt = { shop_name: r.shop_name, invoice_number: r.invoice_number, amount: r.amount, promised_date: r.promised_date, code: r.code };
  } catch {
    heroReceipt = null;
  }
  return <Landing heroReceipt={heroReceipt} lang={lang} support={supportContact()} />;
}
