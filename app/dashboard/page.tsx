import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getMePayload } from "@/lib/auth";
import {
  listShops, listInvoices, outstandingTotal, listPayments,
  listPromises, listReceipts, paymentHistoryForShop, getShopRule,
  getPermissions, listEscalations, openDisputeReason, listCallsForInvoice,
  paidTotalForInvoice, getResolutionNote, listPendingCashPayments,
  listBkashTrxNotes, listUsers, lockedTotalForShop,
} from "@/lib/db";
import { AddShopForm, AddInvoiceForm } from "../AddForms";
import SettlementBlocks from "../SettlementBlocks";
import PromisePanel from "../PromisePanel";
import LedgerCards, { type LedgerCard } from "../LedgerCards";
import ImportPanel from "../ImportPanel";
import PriorityQueue from "../PriorityQueue";
import CallPanel from "../CallPanel";
import LiveCall from "../LiveCall";
import PolicyPanel from "../PolicyPanel";
import RetailerLinkPanel from "../RetailerLinkPanel";
import StaffBar from "../StaffBar";
import DashboardSidebar from "../DashboardSidebar";
import { prioritise, shiftDueDate } from "@/lib/rules";
import { resolveAppBaseUrl } from "@/lib/urls";
import QRCode from "qrcode";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const fmt = (n: number) => "৳" + n.toLocaleString("en-IN");

const pillCls: Record<string, string> = {
  OPEN: "bg-vault-gold/15 text-vault-goldsoft",
  DISPUTED: "bg-red-400/15 text-red-300",
  SETTLED: "bg-emerald-400/15 text-emerald-300",
};

// Design 1 "Vault Sidebar" (v0.11.8): section labels are Space Mono,
// gold, wide-tracked — the same .label atom as the mockup.
function Kicker({ children }: { children: React.ReactNode }) {
  return (
    <p className="font-mono text-[0.62rem] uppercase tracking-[0.18em] text-vault-gold">{children}</p>
  );
}

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="mt-2 font-vault text-[1.5rem] font-semibold leading-tight tracking-[-0.01em] text-vault-ink">
      {children}
    </h2>
  );
}

// Flat Design 1 card: panel bg, 1px hairline border, 16px radius.
// No blur, no shadow — separation comes from borders and background
// steps only, per the premium-dashboard research.
const cardCls =
  "rounded-2xl border border-[rgba(169,178,204,0.18)] bg-vault-panel p-5";

const sourceLabel = (source: string) =>
  source === "BKASH" ? "bKash" : source === "CASH" ? "Cash" : source;

export default async function Dashboard() {
  // Staff-only page (v0.11.0, Phase 1 item 1a-i; moved to /dashboard in
  // v0.11.10 — / is now the public landing page): the ledger, shops,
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
    assignee: e.assignee ?? "",
  }));
  // Staff who can take an escalation (v0.11.8, gap 3): active accounts only.
  const staffNames = listUsers().filter((u) => u.active === 1).map((u) => u.username);

  // --- Design 1 overview figures, all live (v0.11.8) ---
  // Sidebar Promise Lock foot: LOCKED promises in the current ISO week
  // against the shops' weekly caps. The lock is per retailer phone, so
  // both sides aggregate per phone: promised is counted once per phone,
  // and the cap per phone is the largest weekly_cap among its shops
  // (the lock check reads the invoice's own shop cap, so the max is
  // the honest per-phone ceiling). Shops with no phone are their own
  // group. With distinct phones this is exactly Σ locked vs Σ caps.
  const lockByPhone = new Map<string, { promised: number; cap: number }>();
  for (const shop of shops) {
    const key = shop.phone || `shop-${shop.id}`;
    const entry = lockByPhone.get(key) ?? { promised: 0, cap: 0 };
    entry.cap = Math.max(entry.cap, shop.weekly_cap ?? 0);
    lockByPhone.set(key, entry);
  }
  for (const [key, entry] of lockByPhone) {
    const shop = shops.find((s) => (s.phone || `shop-${s.id}`) === key)!;
    entry.promised = lockedTotalForShop(shop.id, todayISO);
  }
  const lockPromised = [...lockByPhone.values()].reduce((s, e) => s + e.promised, 0);
  const lockCap = [...lockByPhone.values()].reduce((s, e) => s + e.cap, 0);
  const keptCount = promises.filter((p) => p.status === "KEPT").length;
  const keptPct = promises.length > 0 ? Math.round((keptCount / promises.length) * 100) : null;
  const disputeCount = invoices.filter((i) => i.status === "DISPUTED").length;
  const dueCount = invoices.filter((i) => i.status === "OPEN").length;
  const pendingCash = listPendingCashPayments();
  const latestMatched = payments
    .filter((p) => p.matched === 1)
    .sort((a, b) => b.id - a.id)[0];
  const latestMatchedInvoice = latestMatched
    ? invoices.find((i) => i.id === latestMatched.invoice_id)
    : undefined;
  // The mockup's static "Tuesday" becomes the real Dhaka day/date.
  const dayLabel = new Date().toLocaleDateString("en-GB", {
    weekday: "long", day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Dhaka",
  });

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

  const stats: { value: string; label: string }[] = [
    { value: fmt(total), label: "Outstanding · confirmed" },
    { value: String(shops.length), label: "Shops" },
    { value: keptPct === null ? "—" : `${keptPct}%`, label: "Promise-kept" },
    { value: String(disputeCount), label: "Dispute open" },
  ];

  return (
    <div className="min-h-screen bg-vault-navy font-vaultbody text-vault-ink antialiased min-[901px]:grid min-[901px]:grid-cols-[216px_1fr]">
      <DashboardSidebar
        counts={{ shops: shops.length, due: dueCount, disputes: disputeCount }}
        lock={{ promised: lockPromised, cap: lockCap }}
      />

      <main className="min-w-0">
        {/* Top bar — the mockup's frame bar, live: address + identity. */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[rgba(169,178,204,0.18)] px-5 py-3">
          <p className="font-mono text-[0.68rem] tracking-[0.08em] text-vault-muted2">
            duemate · dashboard / overview
          </p>
          <StaffBar
            initialMe={getMePayload(
              new Request("http://localhost/", {
                headers: { cookie: (await cookies()).toString() },
              })
            )}
          />
        </div>

        <div id="overview" className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px] scroll-mt-4">
          {/* Header */}
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="font-mono text-[0.62rem] uppercase tracking-[0.18em] text-vault-muted">
                {dayLabel} · Overview
              </p>
              <h1 className="mt-1 font-vault text-[1.85rem] font-semibold leading-tight tracking-[-0.01em]">
                Every taka owed, accounted for.
              </h1>
            </div>
            <a
              href="#add-records"
              className="inline-flex min-h-[42px] items-center rounded-[10px] bg-vault-gold px-4 py-2.5 text-[0.85rem] font-bold text-[#241a02] transition-colors hover:bg-vault-goldsoft"
            >
              + Add Records
            </a>
          </div>

          {/* Stat row */}
          <div className="mt-[22px] grid grid-cols-1 gap-3 min-[481px]:grid-cols-2 min-[901px]:grid-cols-4">
            {stats.map((s) => (
              <div
                key={s.label}
                className="rounded-[14px] border border-[rgba(169,178,204,0.18)] bg-vault-panel p-4"
              >
                <b className="block font-vault text-[1.7rem] font-semibold leading-none text-vault-goldsoft">{s.value}</b>
                <span className="mt-1 block font-mono text-[0.6rem] uppercase tracking-[0.16em] text-vault-muted">{s.label}</span>
              </div>
            ))}
          </div>

          {/* Overview grid: Ledger left, Queue + Settlement right */}
          <div className="mt-3.5 grid grid-cols-1 gap-3.5 min-[901px]:grid-cols-[1.45fr_1fr]">
            <section id="ledger" aria-label="Ledger" className={`${cardCls} scroll-mt-4`}>
              <Kicker>Ledger</Kicker>
              <h2 className="mt-2 font-vault text-[1.18rem] font-semibold">Who owes what</h2>
              <div className="mt-4">
                <LedgerCards cards={cards} />
              </div>
              <div className="my-4 border-t border-[rgba(169,178,204,0.18)]" />
              <p className="text-[0.85rem] leading-relaxed text-vault-muted">
                Add records: a khata photo&apos;s entries wait for your confirm before they count.
              </p>
            </section>

            <div className="flex min-w-0 flex-col gap-3.5">
              <section id="queue" aria-label="Call queue" className={`${cardCls} scroll-mt-4`}>
                <Kicker>Call Queue · Call first</Kicker>
                <h2 className="mt-2 font-vault text-[1.05rem] font-semibold">In this order</h2>
                <div className="mt-4">
                  <PriorityQueue rows={queueRows} />
                </div>
              </section>

              <section id="settlement" aria-label="Settlement" className={`${cardCls} scroll-mt-4`}>
                <Kicker>Settlement</Kicker>
                <h2 className="mt-2 font-vault text-[1.05rem] font-semibold">Latest matched</h2>
                {latestMatched && latestMatchedInvoice ? (
                  <p className="mt-2 text-[0.9rem] leading-relaxed text-vault-muted">
                    {sourceLabel(latestMatched.source)} {fmt(latestMatched.amount)} →{" "}
                    {shopName.get(latestMatchedInvoice.shop_id) ?? ""} → {latestMatchedInvoice.number} →{" "}
                    <b className="font-semibold text-emerald-300">Verified.</b>
                    {pendingCash.length > 0 && (
                      <>
                        {" "}Cash {fmt(pendingCash[0].amount)} from {pendingCash[0].shopName} still needs the
                        owner to confirm it{pendingCash.length > 1 ? ` (${pendingCash.length} waiting)` : ""}.
                      </>
                    )}
                  </p>
                ) : (
                  <p className="mt-2 text-[0.9rem] leading-relaxed text-vault-muted">
                    No matched payments yet — the first verified payment shows here.
                    {pendingCash.length > 0 && (
                      <>
                        {" "}Cash {fmt(pendingCash[0].amount)} from {pendingCash[0].shopName} still needs the
                        owner to confirm it{pendingCash.length > 1 ? ` (${pendingCash.length} waiting)` : ""}.
                      </>
                    )}
                  </p>
                )}
                <p className="mt-3 text-sm">
                  <a href="#settlement-full" className="font-semibold text-vault-gold underline">
                    Open settlement →
                  </a>
                </p>
              </section>
            </div>
          </div>

          {/* 01 · SMART RECORD IMPORT */}
          <section id="import" className="mt-12 scroll-mt-4">
            <Kicker>Smart record import</Kicker>
            <SectionHeading>
              The khata, <span className="italic text-vault-gold">read.</span>
            </SectionHeading>
            <div className="mt-6">
              <ImportPanel />
            </div>
          </section>

          {/* BANGLA AI CALL — DEMO */}
          <section id="call" className="mt-12 scroll-mt-4">
            <Kicker>Bangla AI call — demo</Kicker>
            <SectionHeading>
              Try the Bangla call <span className="italic text-vault-gold">in your browser.</span>
            </SectionHeading>
            <div className="mt-6 grid gap-4 lg:grid-cols-2">
              <LiveCall shops={callShops} />
              <CallPanel shops={callShops} />
            </div>
            <p className="mx-auto mt-6 max-w-md text-xs leading-relaxed text-vault-muted/70">
              Demo — browser only, not a phone call. You play the retailer and
              the real AI answers in Bangla. No live phone calls yet — no
              provider has verified a number, so the call queue&apos;s
              &ldquo;Call by phone&rdquo; button is not a working call either.
            </p>
          </section>

          {/* SETTLEMENT, MATCHED (full working panel) */}
          <section id="settlement-full" className="mt-12 scroll-mt-4">
            <Kicker>Settlement, matched</Kicker>
            <SectionHeading>Payments matched to invoices.</SectionHeading>
            <div className="mt-6">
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
                <h3 className="font-mono text-[0.62rem] uppercase tracking-[0.18em] text-vault-gold">Payments on record</h3>
                {payments.map((p) => (
                  <div key={p.id} className="mt-2 flex items-center justify-between border-t border-dashed border-white/10 pt-2 text-sm">
                    <span className="font-mono text-xs text-vault-muted">{p.reference || "—"}</span>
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

          {/* PROMISEPROOF */}
          <section id="promises" className="mt-12 scroll-mt-4">
            <Kicker>PromiseProof</Kicker>
            <SectionHeading>A promise you can prove.</SectionHeading>
            <div className="mt-6">
              <PromisePanel lockOptions={lockOptions} lockedPromises={lockedPromises} />
            </div>
            {receipt && (
              <div className="mx-auto mt-6 max-w-md -rotate-1 rounded-md bg-[#f6f1e5] p-7 text-left text-[#1c1a15] shadow-[0_30px_60px_-20px_rgba(0,0,0,0.7)]">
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

          {/* RESPONSIBLE AI — disputes + escalations live here */}
          <section id="disputes" className="mt-12 scroll-mt-4">
            <Kicker>Responsible AI</Kicker>
            <SectionHeading>
              A person can <span className="italic text-vault-gold">always step in.</span>
            </SectionHeading>
            <div className="mt-6">
              <PolicyPanel shops={policyShops} openCases={openCases} escalations={escalationRows} staffNames={staffNames} />
            </div>
          </section>

          {/* ADD RECORDS */}
          <section id="add-records" className={`mt-12 scroll-mt-4 ${cardCls}`}>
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

          {/* RETAILER LINKS */}
          <section id="retailer-links" className={`mt-12 scroll-mt-4 ${cardCls}`}>
            <div className="text-left">
              <Kicker>Retailer links</Kicker>
            </div>
            <RetailerLinkPanel shops={shops.map((s) => ({ id: s.id, name: s.name, phone: s.phone }))} />
          </section>

          <footer className="mt-12 font-mono text-[10px] uppercase tracking-[0.22em] text-vault-muted/70">
            DueMate — real database build · seeded demo shops
            <br />
            <a href="/retailer" className="text-vault-gold underline">Retailer view — check your own bills →</a>
          </footer>
        </div>
      </main>
    </div>
  );
}
