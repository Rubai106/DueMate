import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getMePayload } from "@/lib/auth";
import {
  listShops, listInvoices, outstandingTotal, listPayments,
  listPromises, listReceipts, paymentHistoryForShop, getShopRule,
  getPermissions, listEscalations, openDisputeReason, listCallsForInvoice,
  paidTotalForInvoice, getResolutionNote, listPendingCashPayments,
  listBkashTrxNotes,
} from "@/lib/db";
import { AddShopForm, AddInvoiceForm } from "./AddForms";
import SettlementBlocks from "./SettlementBlocks";
import PromisePanel from "./PromisePanel";
import LedgerCards, { type LedgerCard } from "./LedgerCards";
import CoinTower from "./CoinTower";
import ImportPanel from "./ImportPanel";
import PriorityQueue from "./PriorityQueue";
import CallPanel from "./CallPanel";
import LiveCall from "./LiveCall";
import PolicyPanel from "./PolicyPanel";
import RetailerLinkPanel from "./RetailerLinkPanel";
import StaffBar from "./StaffBar";
import { prioritise, shiftDueDate } from "@/lib/rules";
import { resolveAppBaseUrl } from "@/lib/urls";
import QRCode from "qrcode";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const fmt = (n: number) => "৳" + n.toLocaleString("en-IN");

const pillCls: Record<string, string> = {
  OPEN: "bg-gold/15 text-gold-soft",
  DISPUTED: "bg-red-400/15 text-red-300",
  SETTLED: "bg-emerald-400/15 text-emerald-300",
};

function Kicker({ children }: { children: React.ReactNode }) {
  return (
    <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-gold">{children}</p>
  );
}

export default async function Home() {
  // Staff-only page (v0.11.0, Phase 1 item 1a-i): the ledger, shops,
  // invoices and call queue are staff data. Anyone without a staff
  // session — or whose password still must be changed — goes to /login
  // before a single row is read. /retailer and /receipts/verify stay
  // public by design; /admin already gates itself the same way.
  const me = getMePayload(
    new Request("http://localhost/", {
      headers: { cookie: (await cookies()).toString() },
    })
  );
  if (!me.loggedIn || me.mustChangePassword) redirect("/login");
  const shops = listShops();
  const invoices = listInvoices();
  const payments = listPayments();
  const promises = listPromises();
  const receipts = listReceipts();
  const total = outstandingTotal();
  const shopName = new Map(shops.map((s) => [s.id, s.name]));

  const byShop = new Map<number, typeof invoices>();
  for (const inv of invoices) {
    const arr = byShop.get(inv.shop_id) ?? [];
    arr.push(inv);
    byShop.set(inv.shop_id, arr);
  }
  const promiseFor = (invoiceId: number) => promises.find((p) => p.invoice_id === invoiceId);

  const cards: LedgerCard[] = shops.map((shop) => {
    const invs = byShop.get(shop.id) ?? [];
    const primary =
      invs.find((i) => i.status === "DISPUTED") ??
      invs.find((i) => i.status === "OPEN") ??
      invs[0];
    const outstanding = invs
      .filter((i) => i.status !== "SETTLED")
      .reduce((s, i) => s + Math.max(0, i.amount - paidTotalForInvoice(i.id)), 0);
    if (!primary) {
      return { shopName: shop.name, amount: 0, pill: "No invoices", pillCls: pillCls.OPEN, meta: "", detail: "No invoices yet for this shop." };
    }
    const amount = outstanding > 0 ? outstanding : primary.amount;
    const prom = promiseFor(primary.id);
    // A partially-paid invoice shows what is left, not just its total
    // (v0.11.1: bKash installments leave it OPEN until fully covered).
    const primaryPaid = paidTotalForInvoice(primary.id);
    const primaryRemaining = Math.max(0, primary.amount - primaryPaid);
    const meta =
      primary.status === "OPEN" && primaryPaid > 0
        ? `Invoice ${primary.number} · ${fmt(primary.amount)} · ${fmt(primaryPaid)} paid, ${fmt(primaryRemaining)} left · due ${primary.due_date}`
        : `Invoice ${primary.number} · ${fmt(primary.amount)} · due ${primary.due_date}`;
    // What was agreed when a dispute was resolved (smooth dispute flow):
    // shown under the invoice on the staff dashboard. A still-open
    // dispute shows no note — only a resolved one does.
    const resolutionNote = primary.status !== "DISPUTED" ? getResolutionNote(primary.id) : null;
    const metaWithNote = resolutionNote ? `${meta} · Agreed: “${resolutionNote}”` : meta;
    if (primary.status === "DISPUTED") {
      return {
        shopName: shop.name, amount, pill: "Dispute open · no ask", pillCls: pillCls.DISPUTED, meta: metaWithNote,
        detail: "A dispute is open, so the system stays silent about money. A person reviews the damaged cartons.",
      };
    }
    if (primary.status === "SETTLED") {
      const r = receipts.find((x) => x.invoice_number === primary.number);
      return {
        shopName: shop.name, amount, pill: "Settled · matched", pillCls: pillCls.SETTLED, meta: metaWithNote,
        detail: `Paid in full and matched to its invoice.${r ? ` Receipt #${r.code} issued` : ""} — proof, not a score.`,
      };
    }
    if (prom && prom.status === "LOCKED") {
      const eff = shiftDueDate(prom.promised_date, prom.delivery_late_days);
      return {
        shopName: shop.name, amount, pill: "Promise locked", pillCls: pillCls.OPEN, meta: metaWithNote,
        detail: `Payment promised for ${eff}. One reminder, the day before — then quiet.`,
      };
    }
    return {
      shopName: shop.name, amount, pill: "In the call queue", pillCls: pillCls.OPEN, meta: metaWithNote,
      detail: "No promise yet. This shop gets the next consent-based Bangla call.",
    };
  });

  const openInvoices = invoices
    .filter((i) => i.status === "OPEN")
    .map((i) => ({
      id: i.id,
      number: i.number,
      amount: i.amount,
      // Outstanding balance (v0.11.1): a partially-paid invoice stays
      // OPEN, so the bKash amount field defaults to what is left, not
      // the full invoice amount.
      remaining: Math.max(0, i.amount - paidTotalForInvoice(i.id)),
      shopName: shopName.get(i.shop_id) ?? "",
    }));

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

  // Default-deny (v0.11.0, Phase 2 item 2d): a shop with no permission
  // record is NOT callable, so the fallback here is false, not true.
  const permissions = getPermissions();
  const todayISO = new Date().toISOString().slice(0, 10);
  const shopPromiseStats = (shopId: number) => {
    const ps = promises.filter((p) => p.shop_id === shopId);
    return { kept: ps.filter((p) => p.status === "KEPT").length, total: ps.length };
  };
  const queueInput = invoices
    .filter((i) => i.status !== "SETTLED")
    .map((i) => {
      const st = shopPromiseStats(i.shop_id);
      const hist = paymentHistoryForShop(i.shop_id);
      return {
        amount: i.amount, dueDateISO: i.due_date,
        keptPromises: st.kept, totalPromises: st.total, disputeOpen: i.status === "DISPUTED",
        paidOnTime: hist.paidOnTime, totalPaid: hist.totalPaid,
        inv: i,
      };
    });
  const queueRows = prioritise(queueInput, todayISO).map((r) => {
    const q = queueInput[r.index];
    const latest = listCallsForInvoice(q.inv.id)[0];
    return {
      shopName: shopName.get(q.inv.shop_id) ?? "",
      number: q.inv.number, amount: q.inv.amount, dueDate: q.inv.due_date,
      score: r.score, reason: r.reason, disputed: q.disputeOpen,
      invoiceId: q.inv.id,
      permission: permissions.get(q.inv.shop_id) ?? false,
      latestCall: latest
        ? { status: latest.status, outcome: latest.outcome, createdAt: latest.created_at }
        : null,
    };
  });
  const callShops = shops
    .map((shop) => {
      const invs = byShop.get(shop.id) ?? [];
      const primary = invs.find((i) => i.status === "DISPUTED") ?? invs.find((i) => i.status === "OPEN");
      if (!primary) return null;
      return {
        shopId: shop.id, shopName: shop.name, invoiceId: primary.id,
        number: primary.number, amount: primary.amount,
        disputed: primary.status === "DISPUTED",
        disputeReason: primary.status === "DISPUTED" ? openDisputeReason(primary.id) : null,
        permission: permissions.get(shop.id) ?? false,
        phone: shop.phone,
      };
    })
    .filter((x) => x !== null);
  const policyShops = shops.map((s2) => ({
    shopId: s2.id, shopName: s2.name, permission: permissions.get(s2.id) ?? false,
    deliveryRule: getShopRule(s2.id),
  }));
  const openCases = invoices
    .filter((i) => i.status !== "SETTLED")
    .map((i) => ({ invoiceId: i.id, label: `${shopName.get(i.shop_id)} · ${i.number} · ${fmt(i.amount)}` }));
  const escalationRows = listEscalations().map((e) => ({
    id: e.id, shopName: e.shop_name, invoiceNumber: e.invoice_number, summary: e.summary,
  }));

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
    <main className="relative z-10 mx-auto w-full max-w-5xl px-4 sm:px-6 pb-24 text-center">
      <StaffBar
        initialMe={getMePayload(
          new Request("http://localhost/", {
            headers: { cookie: (await cookies()).toString() },
          })
        )}
      />
      <CoinTower />

      {/* HERO */}
      <section className="flex flex-col items-center py-14 sm:py-20">
        <Kicker>DueMate · SCREWERS · FinSphere</Kicker>
        <h1 className="mt-5 text-balance font-display text-6xl font-extrabold leading-[1.05] tracking-[-0.02em] sm:text-7xl">
          Every taka owed,
          <br />
          <span className="italic text-gold">accounted for.</span>
        </h1>
        <div className="mt-10 flex flex-wrap justify-center gap-3">
          {[
            { v: fmt(total), l: "Outstanding" },
            { v: String(shops.length), l: "Shops" },
            { v: String(receipts.length), l: "Receipts issued" },
          ].map((c) => (
            <div key={c.l} className="rounded-2xl border border-white/12 bg-navy-900/70 px-5 py-3 backdrop-blur-md">
              <b className="block font-display text-2xl font-black">{c.v}</b>
              <span className="text-[10px] uppercase tracking-[0.18em] text-white/50">{c.l}</span>
            </div>
          ))}
        </div>
      </section>

      {/* 01 · SMART RECORD IMPORT */}
      <section className="mt-16 sm:mt-20">
        <Kicker>01 · Smart record import</Kicker>
        <h2 className="mt-3 text-balance font-display text-3xl font-bold leading-[1.15] tracking-[-0.01em] sm:text-4xl">
          The khata, <span className="italic text-gold">read.</span>
        </h2>
        <div className="mt-6 sm:mt-8">
          <ImportPanel />
        </div>
      </section>

      {/* 02 · PRIORITISATION */}
      <section className="mt-16 sm:mt-20">
        <Kicker>02 · Prioritisation</Kicker>
        <h2 className="mt-3 text-balance font-display text-3xl font-bold leading-[1.15] tracking-[-0.01em] sm:text-4xl">
          Who gets the next call.
        </h2>
        <div className="mt-6 sm:mt-8">
          <PriorityQueue rows={queueRows} />
        </div>
      </section>

      {/* 03 · THE LEDGER */}
      <section className="mt-16 sm:mt-20">
        <Kicker>03 · The ledger</Kicker>
        <h2 className="mt-3 text-balance font-display text-3xl font-bold leading-[1.15] tracking-[-0.01em] sm:text-4xl">
          One ledger for every shop.
        </h2>
        <div className="mt-6 sm:mt-8">
          <LedgerCards cards={cards} />
        </div>
      </section>

      {/* 04 · BANGLA AI CALL — DEMO */}
      <section className="mt-16 sm:mt-20">
        <Kicker>04 · Bangla AI call — demo</Kicker>
        <h2 className="mt-3 text-balance font-display text-3xl font-bold leading-[1.15] tracking-[-0.01em] sm:text-4xl">
          Try the Bangla call <span className="italic text-gold">in your browser.</span>
        </h2>
        <div className="mt-6 sm:mt-8 grid gap-4 sm:gap-5 lg:grid-cols-2">
          <LiveCall shops={callShops} />
          <CallPanel shops={callShops} />
        </div>
        <p className="mx-auto mt-6 max-w-md text-xs leading-relaxed text-white/40">
          Demo — browser only, not a phone call. You play the retailer and
          the real AI answers in Bangla. No live phone calls yet — no
          provider has verified a number, so the call queue&apos;s
          &ldquo;Call by phone&rdquo; button is not a working call either.
        </p>
      </section>

      {/* 05 · SETTLEMENT, MATCHED (simulated payments are labelled simulated) */}
      <section className="mt-16 sm:mt-20">
        <Kicker>05 · Settlement, matched</Kicker>
        <h2 className="mt-3 text-balance font-display text-3xl font-bold leading-[1.15] tracking-[-0.01em] sm:text-4xl">
          Payments matched to invoices.
        </h2>
        <div className="mt-6 sm:mt-8">
          <SettlementBlocks
            openInvoices={openInvoices}
            isAdmin={me.role === "admin"}
            currentUsername={me.username ?? ""}
            pendingCash={listPendingCashPayments()}
            trxNotes={listBkashTrxNotes()}
          />
        </div>
        {payments.length > 0 && (
          <div className="mt-8 text-left">
            <h3 className="font-mono text-[11px] uppercase tracking-[0.25em] text-gold">Payments on record</h3>
            {payments.map((p) => (
              <div key={p.id} className="mt-2 flex items-center justify-between border-t border-dashed border-white/10 pt-2 text-sm">
                <span className="font-mono text-xs text-white/60">{p.reference || "—"}</span>
                <span className="flex items-center gap-3">
                  <b>{fmt(p.amount)}</b>
                  <span className={p.matched ? "text-emerald-300" : "text-red-300"}>
                    {p.matched ? "matched" : "unmatched"}
                  </span>
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 06 · PROMISEPROOF */}
      <section className="mt-16 sm:mt-20">
        <Kicker>06 · PromiseProof</Kicker>
        <h2 className="mt-3 text-balance font-display text-3xl font-bold leading-[1.15] tracking-[-0.01em] sm:text-4xl">
          A promise you can prove.
        </h2>
        <div className="mt-6 sm:mt-8">
          <PromisePanel lockOptions={lockOptions} lockedPromises={lockedPromises} />
        </div>
        {receipt && (
          <div className="mx-auto mt-6 max-w-md -rotate-1 rounded-md bg-[#f6f1e5] p-7 text-left text-[#1c1a15] shadow-[0_30px_60px_-20px_rgba(0,0,0,0.7)]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <b className="font-display text-xl font-black">PromiseProof Receipt</b>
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
                <p className="flex justify-between"><span className="text-[#1c1a15]/55">Hash</span><b>{receipt.hashKind === "hmac" ? "HMAC-SHA256" : receipt.hashKind === "legacy" ? "SHA-256 (legacy)" : "unknown"} {receipt.hash.slice(0, 12)}…</b></p>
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
      </section>

      {/* 07 · RESPONSIBLE AI */}
      <section className="mt-16 sm:mt-20">
        <Kicker>07 · Responsible AI</Kicker>
        <h2 className="mt-3 text-balance font-display text-3xl font-bold leading-[1.15] tracking-[-0.01em] sm:text-4xl">
          A person can <span className="italic text-gold">always step in.</span>
        </h2>
        <div className="mt-6 sm:mt-8">
          <PolicyPanel shops={policyShops} openCases={openCases} escalations={escalationRows} />
        </div>
      </section>

      {/* ADD RECORDS */}
      <section className="mt-16 sm:mt-20 rounded-3xl border border-white/12 bg-navy-900/70 p-5 text-left backdrop-blur-md sm:p-6">
        <div className="text-center">
          <Kicker>Add records</Kicker>
        </div>
        <div className="mt-6 grid gap-8 sm:mt-8 lg:grid-cols-2 lg:gap-0">
          <div className="lg:pr-8">
            <h3 className="font-mono text-[11px] uppercase tracking-[0.25em] text-gold">Add a shop</h3>
            <div className="mt-3"><AddShopForm /></div>
          </div>
          <div className="border-t border-white/10 pt-8 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
            <h3 className="font-mono text-[11px] uppercase tracking-[0.25em] text-gold">Add an invoice</h3>
            <div className="mt-3"><AddInvoiceForm shops={shops} /></div>
          </div>
        </div>
      </section>

      {/* RETAILER LINKS */}
      <section className="mt-16 sm:mt-20 rounded-3xl border border-white/12 bg-navy-900/70 p-5 text-left backdrop-blur-md sm:p-6">
        <div className="text-center">
          <Kicker>Retailer links</Kicker>
        </div>
        <RetailerLinkPanel shops={shops.map((s) => ({ id: s.id, name: s.name, phone: s.phone }))} />
      </section>

      <footer className="mt-16 font-mono text-[10px] uppercase tracking-[0.22em] text-white/40">
        DueMate — real database build · seeded demo shops
        <br />
        <a href="/retailer" className="text-gold underline">Retailer view — check your own bills →</a>
      </footer>
    </main>
  );
}
