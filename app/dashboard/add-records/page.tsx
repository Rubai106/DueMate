import { listShops } from "@/lib/db";
import { AddShopForm, AddInvoiceForm } from "../../AddForms";
import ImportPanel from "../../ImportPanel";
import { cardCls, Kicker, SectionHeading, TopBar } from "../ui";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Add Records (v0.11.11): this page shows only the record forms and the
// smart record import that belongs with them — nothing else.
export default async function AddRecordsPage() {
  const shops = listShops();

  return (
    <>
      <TopBar section="add records" />

      <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
        {/* ADD RECORDS */}
        <section className={cardCls}>
          <div className="text-left">
            <Kicker>Add records</Kicker>
          </div>
          <div className="mt-6 grid gap-8 lg:grid-cols-2 lg:gap-0">
            <div className="lg:pr-8">
              <h3 className="font-mono text-[0.62rem] uppercase tracking-[0.18em] text-vault-gold">Add a shop</h3>
              <div className="mt-3"><AddShopForm /></div>
            </div>
            <div className="border-t border-[rgba(169,178,204,0.18)] pt-8 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
              <h3 className="font-mono text-[0.62rem] uppercase tracking-[0.18em] text-vault-gold">Add an invoice</h3>
              <div className="mt-3"><AddInvoiceForm shops={shops} /></div>
            </div>
          </div>
        </section>

        {/* 01 · SMART RECORD IMPORT */}
        <section className="mt-12">
          <Kicker>Smart record import</Kicker>
          <SectionHeading>
            The khata,{" "}<span className="italic text-vault-gold">read.</span>
          </SectionHeading>
          <div className="mt-6">
            <ImportPanel />
          </div>
        </section>
      </div>
    </>
  );
}
