import { headers } from "next/headers";
import { listShops, listInvoices, listPromises, getShopRule, listReceipts } from "@/lib/db";
import PromisePanel from "../../PromisePanel";
import CopyHashButton from "./CopyHashButton";
import { resolveAppBaseUrl } from "@/lib/urls";
import QRCode from "qrcode";
import { fmt, Kicker, SectionHeading, TopBar } from "../ui";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Promises (v0.11.11): this page shows only PromiseProof — the lock
// panel and the receipt — nothing else.
export default async function PromisesPage() {
  const shops = listShops();
  const invoices = listInvoices();
  const promises = listPromises();

  // The Lock panel never receives the cap or the locked total — the server
  // checks those privately and answers only yes/no plus a suggested amount.
  const lockOptions = invoices
    .filter((i) => i.status === "OPEN")
    .map((i) => {
      const shop = shops.find((s) => s.id === i.shop_id);
      return {
        invoiceId: i.id,
        number: i.number,
        shopName: shop?.name ?? "",
      };
    });

  const lockedPromises = promises
    .filter((p) => p.status === "LOCKED")
    .map((p) => {
      const rule = p.shop_id ? getShopRule(p.shop_id) : { shiftPerLateDay: 1, maxShiftDays: 7 };
      return {
        id: p.id,
        label: `${p.shop_name} · ${p.invoice_number} · ${fmt(p.amount)}`,
        promisedDate: p.promised_date,
        deliveryLateDays: p.delivery_late_days,
        ruleShiftPerLateDay: rule.shiftPerLateDay,
        ruleMaxShiftDays: rule.maxShiftDays,
      };
    });

  const receipts = listReceipts();
  const receipt = receipts[0];
  // QR for the latest receipt: an inline SVG generated server-side with the
  // `qrcode` package — no external service, no image host. It encodes the
  // public verify URL for this receipt. NEXT_PUBLIC_APP_URL wins when set;
  // otherwise the base comes from this request's own host + protocol, so
  // the QR is an absolute URL on any deployed host (v0.10.0, item E).
  const hdrs = await headers();
  const appBase = resolveAppBaseUrl({
    envUrl: process.env.NEXT_PUBLIC_APP_URL,
    host: hdrs.get("host"),
    forwardedProto: hdrs.get("x-forwarded-proto"),
  });
  const verifyUrl = receipt
    ? `${appBase}/receipts/verify?code=${receipt.code}`
    : "";
  const receiptQr = verifyUrl
    ? await QRCode.toString(verifyUrl, { type: "svg", margin: 1 }).catch(() => "")
    : "";

  return (
    <>
      <TopBar section="promises" />

      <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
        {/* PROMISEPROOF — panel and receipt side by side on wide
            screens (v0.11.11, review item 18): the receipt used to sit
            in a narrow centred column with a large empty area beside
            it. It stacks below the panel on narrow screens. */}
        <section>
          <Kicker>PromiseProof</Kicker>
          <SectionHeading>A promise you can prove.</SectionHeading>
          <div className="mt-6 grid gap-4 xl:grid-cols-[1.55fr_1fr] xl:items-start">
            <PromisePanel lockOptions={lockOptions} lockedPromises={lockedPromises} />
          {receipt && (
            <div className="w-full -rotate-1 rounded-md bg-[#f6f1e5] p-7 text-left text-[#1c1a15] shadow-[0_30px_60px_-20px_rgba(0,0,0,0.7)]">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <b className="font-vault text-xl font-bold">PromiseProof Receipt</b>
                  <p className="mt-0.5 font-mono text-[11px] uppercase tracking-[0.18em] text-[#1c1a15]/55">
                    Voluntary · positive only · no score
                  </p>
                </div>
                <span className="grid h-14 w-14 shrink-0 rotate-6 place-items-center rounded-full border-[3px] border-emerald-700 text-center font-mono text-[9px] font-bold uppercase leading-tight text-emerald-700">
                  Promise<br />kept ✓
                </span>
              </div>
              <div className="mt-4 space-y-1.5 border-t border-dashed border-[#1c1a15]/25 pt-4 font-mono text-[13px]">
                <p className="flex justify-between"><span className="text-[#1c1a15]/55">Receipt</span><b>#{receipt.code}</b></p>
                <p className="flex justify-between"><span className="text-[#1c1a15]/55">Shop</span><b>{receipt.shop_name}</b></p>
                <p className="flex justify-between"><span className="text-[#1c1a15]/55">Invoice</span><b>{receipt.invoice_number}</b></p>
                <p className="flex justify-between"><span className="text-[#1c1a15]/55">Amount</span><b>{fmt(receipt.amount)}</b></p>
                <p className="flex justify-between"><span className="text-[#1c1a15]/55">Promised</span><b>{receipt.promised_date}</b></p>
                <p className="flex justify-between"><span className="text-[#1c1a15]/55">Status</span><b className="text-emerald-700">KEPT ✓</b></p>
                {receipt.hash && (
                  <>
                    {/* The hash IS SHA-256 (v0.11.11, review item 21) —
                        the old "(legacy)" label only said how it was
                        minted, and it read like a weaker algorithm.
                        Shown in full, with a copy button. */}
                    <p className="flex justify-between"><span className="text-[#1c1a15]/55">Hash</span><b>{receipt.hashKind === "hmac" ? "HMAC-SHA256" : "SHA-256"}</b></p>
                    <p className="break-all text-[11px] leading-relaxed text-[#1c1a15]/70">{receipt.hash}</p>
                    <CopyHashButton hash={receipt.hash} />
                  </>
                )}
              </div>
              <p className="mt-3 text-center font-mono text-[11px]">
                <a
                  href={`/receipts/verify?code=${receipt.code}`}
                  className="text-emerald-800 underline"
                >
                  Check this receipt — anyone can verify it
                </a>
              </p>
              {receiptQr && (
                <div className="mt-4 flex flex-col items-center">
                  <div
                    className="h-28 w-28 overflow-hidden rounded bg-white p-1 [&>svg]:h-full [&>svg]:w-full"
                    dangerouslySetInnerHTML={{ __html: receiptQr }}
                  />
                  <p className="mt-2 font-mono text-[10px] text-[#1c1a15]/55">Scan to verify this receipt</p>
                </div>
              )}
            </div>
          )}
          </div>
        </section>
      </div>
    </>
  );
}
