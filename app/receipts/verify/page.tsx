import Link from "next/link";
import { verifyReceipt } from "@/lib/db";
import { formatDateBD } from "@/lib/dates";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const fmt = (n: number) => "৳" + n.toLocaleString("en-IN");

// v0.11.17 (final): plain-text actions are proper buttons.
const ghostBtn =
 "rounded-lg border border-white/20 px-4 py-2 text-sm font-semibold text-white/80 transition-colors hover:border-gold hover:text-white";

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

      {/* Programmatic label (v0.11.16, review item 10): the input used
          to have a placeholder but no label. The focus ring is a real
          visible ring, not just a border change — the default outline
          is removed, so focus must not rely on the border alone. */}
      <label htmlFor="receipt-code" className="mx-auto mt-8 block max-w-md text-left text-sm font-semibold text-white/80">
        Receipt code
      </label>
      <form method="get" className="mx-auto mt-2 flex max-w-md gap-2">
        <input
          id="receipt-code"
          name="code"
          defaultValue={code}
          aria-label="Receipt code"
          placeholder="Receipt code, e.g. DM-K7M2QX9P4R8T3W6Z"
          className="w-full rounded-lg bg-white/5 border border-white/15 px-3 py-2.5 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-gold focus-visible:ring-2 focus-visible:ring-gold focus-visible:ring-offset-2 focus-visible:ring-offset-black"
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
            <p className="flex justify-between"><span className="text-white/50">Promised</span><b>{formatDateBD(result.promised_date)}</b></p>
            <p className="flex justify-between"><span className="text-white/50">Hash</span><b>{result.hashKind === "hmac" ? "HMAC-SHA256" : result.hashKind === "legacy" ? "SHA-256 (legacy)" : "unknown"} {result.hashPrefix}…</b></p>
          </div>
        </div>
      )}

      <p className="mt-8 text-sm">
        <Link href="/" className={`${ghostBtn} inline-flex`}>Back to DueMate</Link>
      </p>
      <p className="mt-3 text-xs leading-relaxed text-white/40">
        A receipt code works like the receipt itself: anyone holding it can check it.
        The check proves the receipt wasn't altered — not who is holding it.
      </p>
    </main>
  );
}
