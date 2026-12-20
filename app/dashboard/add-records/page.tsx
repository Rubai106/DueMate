import { listShops } from "@/lib/db";
import { AddShopForm, AddInvoiceForm } from "../../AddForms";
import ImportPanel from "../../ImportPanel";
import { cardCls, Kicker, SectionHeading, TopBar } from "../ui";
import { dashboardDistributorId } from "../tenant";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Add Records (v0.11.11): this page shows only the record forms and the
// smart record import that belongs with them — nothing else.
export default async function AddRecordsPage({ searchParams }: { searchParams?: Promise<{ shopId?: string }> }) {
  // v0.11.16, tenant isolation (review P0): the invoice form's shop
  // list is this distributor's shops only — a shop from another
  // distributor can neither be picked nor invoiced from here.
  const shops = await listShops(await dashboardDistributorId());
  // ?shopId= preselects that shop in the invoice form (retailer profile
  // "Add invoice", or just after adding a shop). Only this workspace's
  // own shops can be preselected — anything else is ignored.
  const wantedShopId = Number((await searchParams)?.shopId);
  const initialShopId = shops.some((s) => s.id === wantedShopId) ? wantedShopId : undefined;
  // Only id/name/phone cross to the client form: the full shop row
  // carries the retailer's weekly limit, which staff must never see.

  return (
    <>
      <TopBar section="add records" />

      <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
        {/* 01 · SMART RECORD IMPORT — first (v0.11.16, review item 8):
            importing a khata is the first step; the manual forms are
            the fallback underneath. Reorder only — the forms
            themselves are unchanged. */}
        <section>
          <Kicker>Smart record import</Kicker>
          <SectionHeading>
            The khata,{" "}read.
          </SectionHeading>
          <div className="mt-6">
            <ImportPanel />
          </div>
        </section>

        {/* ADD RECORDS */}
        <section className={`mt-12 ${cardCls}`}>
          <div className="text-left">
            <Kicker>Add records</Kicker>
          </div>
          <div className="mt-6 grid gap-8 lg:grid-cols-2 lg:gap-0">
            <div className="lg:pr-8">
              <h3 className="font-mono text-[0.62rem] uppercase tracking-[0.18em] text-vault-gold">Add a shop</h3>
              <div className="mt-3"><AddShopForm /></div>
            </div>
            <div className="border-t border-vault-gold/20 pt-8 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
              <h3 className="font-mono text-[0.62rem] uppercase tracking-[0.18em] text-vault-gold">Add an invoice</h3>
              <div className="mt-3"><AddInvoiceForm shops={shops.map((s) => ({ id: s.id, name: s.name, phone: s.phone }))} initialShopId={initialShopId} /></div>
            </div>
          </div>
        </section>

        {/* WHAT HAPPENS NEXT (design audit item 8): the three steps
            after records land, so the page does not end at the forms. */}
        <section aria-label="What happens next" className={`mt-6 ${cardCls}`}>
          <Kicker>What happens next</Kicker>
          <ol className="mt-4 grid gap-5 sm:grid-cols-3">
            {[
              ["Confirm the rows", "Uncertain rows are held for your review — never guessed."],
              ["Follow-up list fills", "Invoices are ranked by amount and how late they are, ready in Who to contact."],
              ["Send retailer links", "Each shop gets a private Bangla link to check its bill."],
            ].map(([title, body], i) => (
              <li key={title} className="flex gap-3">
                <span aria-hidden className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-vault-gold/15 text-sm font-bold text-vault-gold">
                  {i + 1}
                </span>
                <span>
                  <b className="block text-[0.95rem] font-semibold">{title}</b>
                  <span className="mt-0.5 block text-sm leading-relaxed text-vault-muted">{body}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </>
  );
}
