import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { dashboardSession } from "@/app/dashboard/tenant";
import { getWorkspace } from "@/lib/db";
import { shopProfile, shopRecords } from "@/lib/shop-profile";
import { moneyByShop, EMPTY_POSITION } from "@/lib/money";
import { dhakaDateOf, dhakaTodayISO, formatDateBD } from "@/lib/dates";
import { addDaysISO } from "@/lib/date-input";
import { formatTaka } from "@/lib/format";
import PrintButton from "../PrintButton";
import StatementBills from "../StatementBills";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const metadata: Metadata = { title: "Statement — DueMate", robots: { index: false } };

// A paper the owner can hand to a shop: what is still owed, bill by bill,
// and the payments of the last 90 days. Only confirmed money is taken off;
// money that is only reported is listed apart and says so. Everything is
// read from the records — nothing can be typed here.
const T = {
  en: { back: "Back to the shop", backShort: "Back", other: "বাংলা", print: "Print or save as PDF", printShort: "Print", title: "Statement of account", for: "For", from: "From", date: "Date", total: "Total still owed",
    bills: "Unpaid bills", bill: "Bill", amount: "Amount", settled: "Bill fully paid", none: "No unpaid bills.", more: "On bills not listed here",
    payments: "Payments confirmed in the last 90 days", how: "How", noPay: "No confirmed payments in this period.",
    waiting: "Reported, not confirmed yet. Not taken off the total", unmatched: "Received and confirmed, not yet matched to a bill. Not taken off the total", CASH: "Cash or direct", BKASH: "bKash link", other_: "Other",
    receipt: "Receipt", foot: "If anything here is wrong, tell your distributor before you pay. This statement is not a receipt; each confirmed payment has its own receipt code, which anyone can check at {site}/receipts/verify.", sign: "Distributor", signShop: "Shop" },
  bn: { back: "দোকানের পাতায় ফিরুন", backShort: "ফিরুন", other: "English", print: "ছাপান বা PDF রাখুন", printShort: "ছাপান", title: "হিসাব বিবরণী", for: "দোকান", from: "ডিস্ট্রিবিউটর", date: "তারিখ", total: "মোট এখনও বাকি",
    bills: "বাকি থাকা বিল", bill: "বিল", amount: "টাকা", settled: "বিল পুরো পরিশোধ", none: "কোনো বিল বাকি নেই।", more: "এখানে নেই এমন বিলে",
    payments: "গত ৯০ দিনে নিশ্চিত হওয়া টাকা", how: "কীভাবে", noPay: "এই সময়ে নিশ্চিত হওয়া কোনো টাকা নেই।",
    waiting: "জানানো হয়েছে, এখনও নিশ্চিত হয়নি। মোট থেকে বাদ দেওয়া হয়নি", unmatched: "টাকা পাওয়া গেছে, এখনও কোনো বিলে বসানো হয়নি। মোট থেকে বাদ দেওয়া হয়নি", CASH: "নগদ বা সরাসরি", BKASH: "বিকাশ লিংক", other_: "অন্যান্য",
    receipt: "রসিদ", foot: "কিছু ভুল থাকলে টাকা দেওয়ার আগে ডিস্ট্রিবিউটরকে জানান। এই কাগজ রসিদ নয়। নিশ্চিত হওয়া প্রতিটি টাকার আলাদা রসিদ কোড আছে, {site}/receipts/verify পাতায় যে কেউ মিলিয়ে দেখতে পারেন।", sign: "ডিস্ট্রিবিউটর", signShop: "দোকান" },
} as const;

export default async function StatementPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ lang?: string }> }) {
  const { distributorId, allowed, role } = await dashboardSession();
  if (!allowed) redirect("/login");
  const id = Number((await params).id), lang = (await searchParams).lang === "bn" ? "bn" : "en", t = T[lang];
  if (!Number.isSafeInteger(id) || id <= 0) notFound();
  const today = dhakaTodayISO(), site = (await headers()).get("host") ?? "";
  const [p, ws] = await Promise.all([shopProfile(distributorId, id, role), getWorkspace(distributorId)]);
  if (!p) notFound();
  const [rec, money] = await Promise.all([shopRecords(distributorId, id), moneyByShop(distributorId, today, [id])]);
  const owed = (money.get(id) ?? EMPTY_POSITION).owed;
  const open = p.invoices.filter((i) => i.status !== "SETTLED" && i.remaining > 0).sort((a, b) => a.due_date.localeCompare(b.due_date) || a.id - b.id);
  const listed = open.reduce((n, i) => n + i.remaining, 0), since = addDaysISO(today, -90);
  const paid = rec.payments.filter((x) => x.state === "verified" && x.invoice && dhakaDateOf(x.at) >= since);
  const reported = rec.payments.filter((x) => x.state === "reported"), day = (d: string) => formatDateBD(d, lang);
  const how = (s: string) => (s === "CASH" ? t.CASH : s === "BKASH" ? t.BKASH : t.other_);
  const unmatched = rec.unallocated.reduce((n, u) => n + u.unallocated, 0);
  const daysLate = (d: string) => Math.max(0, Math.round((Date.parse(today) - Date.parse(d.slice(0, 10))) / 86400000));
  const rows = open.map((i) => ({
    id: i.id, number: i.number, due: day(i.due_date.slice(0, 10)), late: i.status === "OPEN" ? daysLate(i.due_date) : 0, disputed: i.status === "DISPUTED", amount: i.amount, paid: i.allocated, credit: i.credited, left: i.remaining,
    waiting: Math.min(i.remaining, reported.filter((x) => x.invoice === i.number).reduce((n, x) => n + x.amount, 0)),
    payments: rec.payments.filter((x) => x.state === "verified" && x.invoice === i.number).map((x) => ({ id: String(x.id), on: day(dhakaDateOf(x.at)), how: how(x.source), amount: x.amount })),
  }));
  const settled = new Set(p.invoices.filter((i) => i.status === "SETTLED").map((i) => i.number)), whole = (n: string | null | undefined) => ((n ?? "").length <= 18 ? "whitespace-nowrap" : "[overflow-wrap:anywhere]");
  const th = "border-b border-ink/40 py-2 pr-3 text-left text-[0.8rem] font-semibold last:pr-0", td = "border-b border-hairline py-2 pr-3 align-top last:pr-0", num = " whitespace-nowrap !text-right tabular-nums";
  return (
    <div lang={lang} className="min-h-screen bg-paper font-body text-ink print:bg-white">
      <div className="sticky top-0 z-20 border-b border-hairline bg-paper print:hidden"><div className="mx-auto flex max-w-[52rem] items-center gap-x-4 px-4 py-2 sm:gap-x-5">
        <a href={`/dashboard/shops/${id}`} className="mr-auto inline-flex min-h-11 items-center text-sm font-semibold text-accent"><span aria-hidden="true" className="mr-1.5">←</span><span className="max-sm:hidden">{t.back}</span><span className="sm:hidden">{t.backShort}</span></a>
        <a href={`/statement/${id}?lang=${lang === "bn" ? "en" : "bn"}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-accent">{t.other}</a>
        <PrintButton label={t.print} short={t.printShort} />
      </div></div>
      <main className="mx-auto max-w-[52rem] bg-white px-4 py-7 text-[0.95rem] sm:my-8 sm:rounded-xl sm:border sm:border-hairline sm:px-9 print:m-0 print:max-w-none print:border-0 print:p-0">
        <h1 className="text-[1.6rem] font-extrabold leading-tight">{t.title}</h1>
        <dl className="mt-4 grid gap-x-8 gap-y-3 sm:grid-cols-3">
          {([[t.from, ws?.name ?? "", ws?.owner_mobile ?? ""], [t.for, p.shop.name, p.shop.phone ?? ""], [t.date, day(today), ""]] as const).map(([k, v, sub]) => (
            <div key={k} className="min-w-0"><dt className="text-[0.8rem] text-muted">{k}</dt><dd className="font-bold [overflow-wrap:anywhere]">{v}{sub && <span className="block text-sm font-normal tabular-nums">{sub}</span>}</dd></div>
          ))}
        </dl>
        <p className="mt-6 flex flex-wrap items-baseline justify-between gap-2 border-y-2 border-ink py-3"><b>{t.total}</b><b className="text-[1.6rem] tabular-nums">{formatTaka(owed)}</b></p>

        <h2 className="mt-7 font-bold">{t.bills}</h2>
        {open.length === 0 ? <p className="mt-2">{t.none}</p> : (
          <StatementBills lang={lang} bills={rows} />
        )}
        {owed !== listed && <p className="mt-2 text-sm">{t.more}: <b>{formatTaka(owed - listed)}</b></p>}
        {reported.length > 0 && <p className="mt-3 rounded-lg bg-[#fdf6e2] px-3 py-2 text-sm text-[#5c4200] print:bg-transparent print:px-0 print:text-ink">{t.waiting}: <b>{formatTaka(reported.reduce((n, x) => n + x.amount, 0))}</b></p>}
        {unmatched > 0 && <p className="mt-3 text-sm">{t.unmatched}: <b>{formatTaka(unmatched)}</b></p>}

        <h2 className="mt-7 font-bold">{t.payments}</h2>
        {paid.length === 0 ? <p className="mt-2">{t.noPay}</p> : (
          <table className="mt-1 w-full border-collapse">
            <thead><tr><th scope="col" className={th}>{t.date}</th><th scope="col" className={th}>{t.bill}</th><th scope="col" className={`${th} max-sm:hidden print:table-cell`}>{t.how}</th><th scope="col" className={th + num}>{t.amount}</th></tr></thead>
            <tbody>{paid.map((x) => <tr key={x.id} className="break-inside-avoid"><td className={td}><span className="whitespace-nowrap">{day(dhakaDateOf(x.at))}</span><span className="block text-[0.82rem] text-muted sm:hidden print:hidden">{how(x.source)}</span></td><td className={td}><span className={whole(x.invoice)}>{x.invoice}</span>{settled.has(x.invoice ?? "") && <span className="block text-[0.82rem] text-muted">{t.settled}</span>}{x.receiptCode && <a href={`/receipts/verify?code=${x.receiptCode}`} className="block text-[0.82rem] text-accent [overflow-wrap:anywhere] max-sm:py-2 print:text-ink">{t.receipt} <span className="font-mono">{x.receiptCode}</span></a>}</td><td className={`${td} max-sm:hidden print:table-cell`}>{how(x.source)}</td><td className={td + num}>{formatTaka(x.amount)}</td></tr>)}</tbody>
          </table>
        )}
        <p className="mt-7 text-sm text-muted [overflow-wrap:anywhere]">{t.foot.replace("{site}", site)}</p>
        <div className="mt-14 hidden grid-cols-2 gap-16 text-sm print:grid"><p className="border-t border-ink pt-1">{t.sign}</p><p className="border-t border-ink pt-1">{t.signShop}</p></div>
      </main>
    </div>
  );
}
