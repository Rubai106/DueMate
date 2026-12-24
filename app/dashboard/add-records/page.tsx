import { listRoutes, listShops } from "@/lib/db";
import { AddShopForm, AddInvoiceForm } from "../../AddForms";
import ImportPanel from "../../ImportPanel";
import AddChoice from "./AddChoice";
import { TopBar } from "../ui";
import { Disclosure, Page, PageHeader } from "../kit";
import { dashboardDistributorId, dashboardSession } from "../tenant";
import { khataReaderGate } from "@/lib/workspace";
import { dhakaTodayISO } from "@/lib/dates";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Add or import: one choice first, then one form. A business with no shops
// starts on the import, because a whole list is quicker than typing.
const heading = "text-[1.25rem] font-bold tracking-[-0.01em]";

export default async function AddRecordsPage({ searchParams }: { searchParams?: Promise<{ shopId?: string }> }) {
  // v0.11.16, tenant isolation (review P0): the invoice form's shop
  // list is this distributor's shops only — a shop from another
  // distributor can neither be picked nor invoiced from here.
  const shops = await listShops(await dashboardDistributorId());
  const reader = await khataReaderGate(await dashboardDistributorId());
  const routes = (await dashboardSession()).role === "admin" ? await listRoutes(await dashboardDistributorId()) : [];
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
        <PageHeader title="Add retailers and invoices" sub="What are you adding?" />
        <AddChoice start={shops.length > 0 ? "bill" : "many"}
          many={<ImportPanel shops={shops.map((s) => s.name)} ai={reader.ok} today={dhakaTodayISO()} />}
          shop={<section aria-labelledby="add-shop-h">
            <h2 id="add-shop-h" className={heading}>Add a shop</h2>
            <div className="mt-4"><AddShopForm routes={routes.map((r) => ({ id: r.id, name: r.name }))} /></div>
          </section>}
          bill={<section aria-labelledby="add-invoice-h">
            <h2 id="add-invoice-h" className={heading}>Add an invoice</h2>
            <div className="mt-4"><AddInvoiceForm shops={shops.map((s) => ({ id: s.id, name: s.name, phone: s.phone }))} initialShopId={initialShopId} /></div>
          </section>} />
        <Disclosure summary="What happens next" className="mt-8 border-t border-hairline pt-4">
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
