import Link from "next/link";
import { notFound } from "next/navigation";
import { cardCls, Kicker, TopBar } from "../../ui";
import { dashboardSession } from "../../tenant";
import { shopProfile } from "@/lib/shop-profile";
import { listDistributorCommitments } from "@/lib/commitments";
import { listUsers } from "@/lib/db";
import { formatTaka } from "@/lib/format";
import OurCommitments from "../../../OurCommitments";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// v0.24.0 — the retailer relationship profile. Where am I: one shop.
// What does it mean: money split by how certain it is (verified,
// reported, disputed, agreed, proposed). What next: the computed next
// steps. Staff of this workspace only; an SR is redirected by the layout
// and gets no tenant here.
const STATE_LABEL: Record<string, string> = {
  verified: "Verified", reported: "Reported — not verified", disputed: "Disputed", agreed: "Agreed by the retailer",
  proposed: "Proposed — not agreed", ours: "Our commitment", info: "Record", unknown: "Unknown",
};
const STATE_CLS: Record<string, string> = {
  verified: "border-emerald-500/60", reported: "border-amber-400/70", disputed: "border-red-400/70", agreed: "border-sky-400/70",
  proposed: "border-dashed border-sky-400/70", ours: "border-violet-400/70", info: "border-hairline", unknown: "border-hairline",
};
const CONTACT_PREF: Record<string, string> = { phone: "Phone call", in_person: "In person / SR visit", retailer_link: "Bill link", whatsapp: "WhatsApp message" };

export default async function ShopProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { distributorId } = await dashboardSession();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id <= 0) notFound();
  const p = await shopProfile(distributorId, id);
  if (!p) notFound();
  const [ours, users] = await Promise.all([listDistributorCommitments(distributorId, { shopId: id }), listUsers(distributorId)]);
  const m = p.money;
  const tiles: [string, number, string, string][] = [
    ["Outstanding (undisputed)", m.outstanding, "What the shop owes now, after verified payments and approved credit notes", "#invoices"],
    ["Overdue", m.overdue, "Part of the outstanding amount past its due date", "#invoices"],
    ["Disputed", m.disputed, "Under review — not asked for until decided", "/dashboard/disputes"],
    ["Verified payments", m.verified, "Money the owner confirmed receiving", "#timeline"],
    ["Reported, not verified", m.pending_cash, "Cash reported by staff or SR; not counted yet", "/dashboard/settlement"],
    ["Committed by the retailer", m.committed, "Confirmed commitments not yet due or settled — not money", "/dashboard/promises"],
  ];
  return (
    <>
      <TopBar section="retailers" />
      <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
        <nav aria-label="Breadcrumb" className="text-sm text-vault-muted"><Link className="text-vault-gold" href="/dashboard/ledger">Ledger</Link> / Retailer</nav>
        <section className={cardCls + " mt-3"} aria-label="Retailer">
          <Kicker>Retailer profile</Kicker>
          <h1 className="mt-1 font-vault text-xl font-semibold">{p.shop.name}</h1>
          <dl className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            <div><dt className="inline text-vault-muted">Phone · </dt><dd className="inline font-mono">{p.shop.phone || "none on file"}</dd></div>
            <div><dt className="inline text-vault-muted">Prefers · </dt><dd className="inline">{p.shop.preferred_contact ? CONTACT_PREF[p.shop.preferred_contact] : "not recorded"}{p.shop.contact_note ? ` — ${p.shop.contact_note}` : ""}</dd></div>
            <div><dt className="inline text-vault-muted">Phone contact · </dt><dd className="inline">{p.shop.contact.withdrawn ? "withdrawn by the retailer" : p.shop.contact.allowed ? `allowed (${p.shop.contact.granted_by ?? "recorded"})` : "not granted"}</dd></div>
            <div><dt className="inline text-vault-muted">Route · </dt><dd className="inline">{p.shop.route ?? "none"}{p.shop.sr ? ` · SR ${p.shop.sr}` : ""}</dd></div>
            <div><dt className="inline text-vault-muted">Credit limit · </dt><dd className="inline">{p.shop.credit_limit === null ? "none set" : formatTaka(p.shop.credit_limit)}</dd></div>
            <div><dt className="inline text-vault-muted">Customer since · </dt><dd className="inline">{p.shop.created_at.slice(0, 10)}</dd></div>
          </dl>
        </section>

        <section aria-label="Money" className="mt-4 grid gap-3 sm:grid-cols-3">
          {tiles.map(([label, v, help, href]) => (
            <a key={label} href={href} className={cardCls + " block"}>
              <p className="text-xs text-vault-muted">{label}</p>
              <p className="font-vault text-lg font-semibold">{formatTaka(v)}</p>
              <p className="mt-1 text-xs text-vault-muted">{help}</p>
            </a>
          ))}
        </section>
        {m.pending_credits > 0 && <p className="mt-2 text-sm">Credit notes waiting for approval: {formatTaka(m.pending_credits)} (not deducted yet).</p>}

        <section aria-labelledby="next" className={cardCls + " mt-4"}>
          <h2 id="next" className="font-semibold">Next steps</h2>
          {p.next.length === 0 ? <p className="mt-1 text-sm text-vault-muted">Nothing needs action for this retailer.</p> : (
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{p.next.map((n) => <li key={n.text}><a className="text-vault-gold" href={n.href}>{n.text}</a></li>)}</ul>
          )}
        </section>

        <section id="invoices" aria-labelledby="inv-h" className={cardCls + " mt-4 overflow-x-auto"}>
          <h2 id="inv-h" className="font-semibold">Invoices · {p.money.open_invoices} unsettled</h2>
          <table className="mt-2 w-full min-w-[720px] text-sm">
            <thead className="text-left text-xs text-vault-muted"><tr><th className="py-2">Invoice</th><th>Due</th><th>Original</th><th>Verified paid</th><th>Credits</th><th>Remaining</th><th>Status</th></tr></thead>
            <tbody>{p.invoices.map((i) => (
              <tr key={i.id} className="border-t border-hairline">
                <td className="py-2 font-mono">{i.number}</td><td>{i.due_date}{i.days_overdue > 0 && i.status === "OPEN" ? ` · ${i.days_overdue}d late` : ""}</td>
                <td className="font-mono">{formatTaka(i.amount)}</td><td className="font-mono">{formatTaka(i.allocated)}</td><td className="font-mono">{formatTaka(i.credited)}</td>
                <td className="font-mono font-semibold">{formatTaka(i.remaining)}</td>
                <td>{i.status === "DISPUTED" ? `Disputed ${i.dispute_reference ?? ""}${i.disputed_amount ? ` · ${formatTaka(i.disputed_amount)} of it` : ""}` : i.status.toLowerCase().replaceAll("_", " ")}</td>
              </tr>))}</tbody>
          </table>
        </section>

        <OurCommitments shopId={p.shop.id} rows={ours.map((c) => ({ ...c, created_at: String(c.created_at), closed_at: c.closed_at ? String(c.closed_at) : null }))}
          invoices={p.invoices.filter((i) => i.remaining > 0).map((i) => ({ id: i.id, number: i.number }))}
          users={users.filter((u) => u.active === 1 && u.role !== "sr").map((u) => ({ id: u.id, username: u.username }))} />

        <section id="timeline" aria-labelledby="tl-h" className={cardCls + " mt-4"}>
          <h2 id="tl-h" className="font-semibold">What happened, newest first</h2>
          <p className="text-xs text-vault-muted">Each entry says how certain it is: verified, reported, disputed, agreed by the retailer, proposed, or our own commitment.</p>
          {p.timeline.length === 0 ? <p className="mt-2 text-sm text-vault-muted">No records yet.</p> : (
            <ol className="mt-3 space-y-2">{p.timeline.map((t, k) => (
              <li key={k} className={`border-l-4 pl-3 text-sm ${STATE_CLS[t.state] ?? "border-hairline"}`}>
                <p><span className="font-semibold">{t.title}</span> <span className="text-xs text-vault-muted">· {STATE_LABEL[t.state]} · {new Date(t.at).toLocaleString("en-GB", { timeZone: "Asia/Dhaka", dateStyle: "medium", timeStyle: "short" })}</span></p>
                <p className="text-vault-muted">{t.detail}</p>
              </li>))}</ol>
          )}
        </section>
      </div>
    </>
  );
}
