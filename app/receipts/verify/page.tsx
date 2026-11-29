import Link from "next/link";
import { verifyReceipt } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const fmt = (n: number) => "৳" + n.toLocaleString("en-IN");

// Public receipt check — no login needed. Anyone holding a receipt
// code can check it.
//
// Honest limit, stated plainly: a receipt code is bearer-checkable by
// design. Whoever holds the code can verify it, and a photocopied receipt
// checks exactly like the original. The HMAC-SHA256 fingerprint (plain
// SHA-256 on receipts issued before v0.11.0 Phase 3, shown as "legacy")
// only proves the receipt's facts were not tampered with after issue —
// it does not prove who is holding the paper. Treat the code like the
// receipt itself: keep it, share it to prove payment, and don't expect
// it to identify the holder.
export default async function VerifyReceiptPage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string }>;
}) {
  const { code: rawCode } = await searchParams;
  const code = (rawCode ?? "").trim();
  const result = code ? verifyReceipt(code) : null;

  return (
    <main className="relative z-10 mx-auto max-w-xl px-5 py-16 text-center">
      <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-gold">DueMate · PromiseProof</p>
      <h1 className="mt-4 font-display text-4xl font-black sm:text-5xl">Check a receipt</h1>

      <form method="get" className="mx-auto mt-8 flex max-w-md gap-2">
        <input
          name="code"
          defaultValue={code}
          placeholder="Receipt code, e.g. DM-1042"
          className="w-full rounded-lg bg-white/5 border border-white/15 px-3 py-2.5 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-gold"
        />
        <button
          type="submit"
          className="shrink-0 rounded-lg bg-gold px-5 py-2.5 text-sm font-bold text-[#231600] transition-colors hover:bg-gold-soft"
        >
          Check
        </button>
      </form>

      {!code && (
        <p className="mt-8 text-sm leading-relaxed text-white/60">
          Enter a PromiseProof receipt code above, or scan the QR on a receipt. No login needed.
        </p>
      )}

      {code && !result && (
        <div className="mx-auto mt-8 max-w-md rounded-3xl border border-red-400/40 bg-red-400/10 p-6 text-left">
          <b className="font-display text-xl font-black text-red-300">Not a valid receipt ✕</b>
          <p className="mt-2 text-sm leading-relaxed text-white/75">
            No receipt with code <span className="font-mono font-bold">{code}</span> exists.
            Check the code for a typo, or ask the distributor for the correct one.
          </p>
        </div>
      )}

      {code && result && (
        <div
          className={`mx-auto mt-8 max-w-md rounded-3xl border p-6 text-left ${
            result.valid
              ? "border-emerald-400/40 bg-emerald-400/10"
              : "border-red-400/40 bg-red-400/10"
          }`}
        >
          <b className={`font-display text-xl font-black ${result.valid ? "text-emerald-300" : "text-red-300"}`}>
            {result.valid ? "Valid receipt ✓" : "Receipt does not check out ✕"}
          </b>
          <p className="mt-2 text-sm leading-relaxed text-white/75">
            {result.valid
              ? "This receipt's facts match its fingerprint — it was issued by DueMate and has not been altered since."
              : "This receipt's facts do not match its fingerprint — it may have been altered. Ask a person to review it."}
          </p>
          <div className="mt-4 space-y-1.5 border-t border-dashed border-white/20 pt-4 font-mono text-[13px]">
            <p className="flex justify-between"><span className="text-white/50">Receipt</span><b>#{result.code}</b></p>
            <p className="flex justify-between"><span className="text-white/50">Shop</span><b>{result.shop_name}</b></p>
            <p className="flex justify-between"><span className="text-white/50">Invoice</span><b>{result.invoice_number}</b></p>
            <p className="flex justify-between"><span className="text-white/50">Amount</span><b>{fmt(result.amount)}</b></p>
            <p className="flex justify-between"><span className="text-white/50">Promised</span><b>{result.promised_date}</b></p>
            <p className="flex justify-between"><span className="text-white/50">Hash</span><b>{result.hashKind === "hmac" ? "HMAC-SHA256" : result.hashKind === "legacy" ? "SHA-256 (legacy)" : "unknown"} {result.hashPrefix}…</b></p>
          </div>
        </div>
      )}

      <p className="mt-8 text-sm">
        <Link href="/" className="text-gold-soft underline">Back to DueMate</Link>
      </p>
      <p className="mt-3 text-xs leading-relaxed text-white/40">
        A receipt code works like the receipt itself: anyone holding it can check it.
        The check proves the receipt wasn't altered — not who is holding it.
      </p>
    </main>
  );
}
