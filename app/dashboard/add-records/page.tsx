import { listShops } from "@/lib/db";
import { AddShopForm, AddInvoiceForm } from "../../AddForms";
import ImportPanel from "../../ImportPanel";
import { TopBar } from "../ui";
import { Disclosure, Page, PageHeader } from "../kit";
import { dashboardDistributorId } from "../tenant";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Add Records (v0.11.11): this page shows only the record forms and the
// smart record import that belongs with them — nothing else.
// v0.28.0: three equal task cards. The import card grows to the full width
// while its rows are being checked (data-wide in ImportPanel).
const task = "min-w-0 rounded-xl border border-hairline bg-surface shadow-card md:col-span-3 xl:col-span-2 peer-data-[wide=true]:xl:col-span-3";
const taskTitle = "border-b border-hairline px-4 py-3 text-[0.95rem] font-semibold";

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
      <TopBar section="add records" hideTitle />
      <Page>
        <PageHeader title="Add retailers and invoices" sub="Import a whole list, or type one in." />
        {/* Import first (v0.11.16, review item 8): it is the first step for a
            new distributor; the manual forms follow. */}
        <div className="mt-5 grid grid-cols-1 items-stretch gap-5 md:grid-cols-6">
          <ImportPanel />
          <section aria-labelledby="add-shop-h" className={task}>
            <h2 id="add-shop-h" className={taskTitle}>Add a shop</h2>
            <div className="p-4"><AddShopForm /></div>
          </section>
          <section aria-labelledby="add-invoice-h" className={task}>
            <h2 id="add-invoice-h" className={taskTitle}>Add an invoice</h2>
            <div className="p-4"><AddInvoiceForm shops={shops.map((s) => ({ id: s.id, name: s.name, phone: s.phone }))} initialShopId={initialShopId} /></div>
          </section>
        </div>
        <Disclosure summary="What happens next" className="mt-5 max-w-2xl">
          <ol className="list-decimal space-y-1 pl-5">
            <li>Import rows that are uncertain are held for your review — never guessed.</li>
            <li>Invoices appear in <a className="font-semibold text-vault-gold hover:text-vault-goldsoft" href="/dashboard/queue">Follow-up</a>, ranked by amount and how late they are.</li>
            <li>From each retailer’s page you can send a private Bangla link to check their bill.</li>
          </ol>
        </Disclosure>
      </Page>
    </>
  );
}
