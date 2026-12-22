import type { Metadata } from "next";
import { getDemoHeroReceipt } from "@/lib/db";
import Landing, { type HeroReceipt } from "./Landing";

export const metadata: Metadata = {
  title: "DueMate — Unpaid invoices become promises retailers set themselves",
  description:
    "Check the bill, agree a date, and track each payment.",
};

// v0.12.1, post-§16 owner-approved batch (audit J-P2-01): the hero
// states the proposition in one sentence, and the artefact below it is
// a REAL record from the database — the latest receipt on the demo
// seed — never a made-up number. The page is force-dynamic so the
// artefact is read fresh per request (and hidden entirely on any
// non-demo database, so no real retailer's record ever appears on the
// public landing). A failed read renders no artefact, never a crash.
export const dynamic = "force-dynamic";

export default async function LandingPage() {
  let heroReceipt: HeroReceipt | null = null;
  try {
    const r = await getDemoHeroReceipt();
    // Only what the page shows goes to the browser.
    if (r) heroReceipt = { shop_name: r.shop_name, invoice_number: r.invoice_number, amount: r.amount, promised_date: r.promised_date, code: r.code };
  } catch {
    heroReceipt = null;
  }
  return <Landing heroReceipt={heroReceipt} />;
}
