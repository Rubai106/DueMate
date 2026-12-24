"use client";
import { useMemo, useRef, useState } from "react";
import { cleanShopName, khataBillNumber, khataDayProblem, nearShops, pageSum, rowSums, sameName, type KhataField, type KhataPage } from "@/lib/khata";
import { addDaysISO, isISODate } from "@/lib/date-input";
import { formatDateBD } from "@/lib/dates";
import { formatTaka, parseTakaInput, takaDigits } from "@/lib/format";
import { ghostBtn, goldBtn, inputCls } from "@/lib/ui";
import { Chip, Icon } from "./dashboard/kit";
import DateInput from "./DateInput";

// The page a person checks before anything is saved: the photo on one side,
// what was read on the other. Code does the sums (lib/khata.ts); this screen
// shows what does not add up and will not save it unseen.

export interface KhataSaveRow { shopName: string; number: string; amount: number; dueDate: string; uncertain: boolean; paid?: number; khataDate?: string; khataBalance?: number; note?: string }
export interface KhataLeft { payments: { shop: string; amount: number; date: string }[]; notes: string[] }

interface Row { id: number; date: string; shop: string; billNo: string; baki: string; paid: string; balance: string; unsure: KhataField[]; seen: boolean; newShop: boolean; payOnly: boolean; second: boolean }
const FIELD: Record<KhataField, string> = { date: "date", shop: "shop name", baki: "Baki", paid: "Paid", balance: "Balance", lines: "lines", billNo: "bill number" };
const taka = (s: string): number | null => { const n = parseTakaInput(s); return s.trim() && Number.isInteger(n) && n >= 0 ? n : null; };
const TERMS = [[0, "Same day"], [7, "7 days"], [15, "15 days"], [30, "30 days"]] as const;
const box = " min-h-11 !px-2.5 font-normal";
const label = "block min-w-0 text-xs font-medium text-vault-muted lg:[&>span]:sr-only";
const small = "min-h-11 rounded-lg px-2 text-sm font-semibold";

export default function KhataReview({ page, photo, shops, busy, onSave, today }: {
  page: KhataPage; photo: string; shops: string[]; busy: boolean; today: string; onSave: (rows: KhataSaveRow[], left: KhataLeft) => void;
}) {
  const [rows, setRows] = useState<Row[]>(() => page.rows.map((r, id) => ({ id, date: r.date, shop: r.shop, billNo: r.billNo, baki: r.baki === null ? "" : String(r.baki), paid: r.paid ? String(r.paid) : "", balance: r.balance === null ? "" : String(r.balance), unsure: r.unsure, seen: false, newShop: false, second: false, payOnly: !r.baki && (r.paid ?? 0) > 0 && !r.unsure.includes("baki") })));
  const [notes, setNotes] = useState(() => page.notes.map((n) => ({ ...n, row: n.row as number | null })));
  const [terms, setTerms] = useState<number | null>(null), [one, setOne] = useState(page.oneShop);
  const [compared, setCompared] = useState(false);
  const dueRef = useRef<HTMLFieldSetElement>(null);
  const known = useMemo(() => new Map(shops.map((s) => [sameName(s), s])), [shops]);
  // The name as it stands in the list, so a bill never opens a second shop
  // because of a dot or a differently typed letter.
  const nameOf = (s: string) => known.get(sameName(s)) ?? cleanShopName(s);
  const set = (id: number, change: Partial<Row>, field?: KhataField) => { setCompared(false); setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...change, seen: change.seen ?? false, unsure: field ? r.unsure.filter((f) => f !== field) : r.unsure } : r))); };
  const remove = (id: number) => { setCompared(false); setRows((rs) => rs.filter((r) => r.id !== id)); setNotes((ns) => ns.map((n) => (n.row === id ? { ...n, row: null } : n))); };

  const money = rows.map((r) => ({ shop: r.shop, baki: taka(r.baki), paid: taka(r.paid), balance: taka(r.balance) }));
  const sums = rowSums(money), sum = pageSum(money, page.total);
  // A line with only a payment is not a bill. It is kept in view and handed
  // over after saving, because which bill it pays is for the owner to say.
  // Two real bills can say the same: a person says so, and the second gets "-2".
  const made = rows.map((r, i) => (!r.billNo.trim() && isISODate(r.date) && nameOf(r.shop) && money[i].baki ? khataBillNumber(r.date, nameOf(r.shop), money[i].baki!) : ""));
  const numbers = rows.map((r, i) => { const k = made[i] ? made.slice(0, i).filter((n) => n === made[i]).length : 0; return (r.billNo.trim() || (k && r.second ? `${made[i]}-${k + 1}` : made[i])).toUpperCase(); });
  const view = rows.map((r, i) => {
    const m = money[i], near = r.newShop ? [] : nearShops(r.shop, shops), twin = numbers[i] ? numbers.indexOf(numbers[i]) : i;
    const again = twin >= 0 && twin < i && !rows[twin].payOnly;
    // "must": cannot be saved like this. "look": may be right, a person says so.
    const iso = isISODate(r.date) ? r.date : "", day = r.date && !iso ? "the date is not a real day" : khataDayProblem(iso, today);
    const must = [day, ...(!nameOf(r.shop) ? ["no shop name"] : []), ...(!m.baki ? ["no Baki amount"] : []), ...(r.paid.trim() && m.paid === null ? ["Paid is not a whole amount"] : []),
      ...(m.baki && (m.paid ?? 0) > m.baki ? ["Paid is more than Baki"] : []), ...(again ? [r.billNo.trim() ? `the same bill number as row ${twin + 1}` : `the same shop, day and amount as row ${twin + 1}`] : [])].filter((x): x is string => !!x);
    const look = [...(r.unsure.includes("lines") ? ["the lines may be mixed up"] : []), ...r.unsure.filter((f) => f !== "lines").map((f) => `the ${FIELD[f]} is hard to read`),
      ...(sums[i].state === "differs" ? [`${formatTaka(m.baki ?? 0)} less ${formatTaka(m.paid ?? 0)} is ${formatTaka(sums[i].expected)}, but the page says ${formatTaka(m.balance ?? 0)}`] : [])];
    return { r, i, m, near, again, must, look, open: must.length > 0 || near.length > 0 || (look.length > 0 && !r.seen), due: iso && terms !== null ? addDaysISO(iso, terms) : "" };
  });
  const bills = view.filter((v) => !v.r.payOnly), pays = view.filter((v) => v.r.payOnly);
  const open = bills.filter((v) => v.open).length, noShop = rows.some((r) => !r.shop.trim());
  const differ = bills.filter((v) => sums[v.i].state === "differs").length, unproved = bills.filter((v) => sums[v.i].state === "no_balance").length;
  // Two independent readings agree: every row's own sum, and the page's total.
  const proved = differ === 0 && unproved === 0 && sum.state === "matches";
  const billed = bills.reduce((a, v) => a + (v.m.baki ?? 0), 0), paid = bills.reduce((a, v) => a + (v.m.paid ?? 0), 0);
  const ready = bills.length > 0 && open === 0 && terms !== null && (proved || compared);

  const checks: [boolean, string][] = [
    [differ === 0 && unproved === 0, differ ? `${differ} row${differ === 1 ? " does" : "s do"} not add up. Look at the marked rows.` : unproved === bills.length ? "No Balance is written, so the rows cannot check themselves." : unproved ? `${unproved} row${unproved === 1 ? " has" : "s have"} no Balance to check against.` : "In every row, Baki less Paid gives the written Balance."],
    [sum.state === "matches", sum.state === "matches" ? `The rows add up to the page’s own total, ${formatTaka(page.total!)}.` : sum.state === "none" ? "No total is written on this page." : `The page says ${formatTaka(page.total!)}, but the rows make ${formatTaka(sum.owed)}. A number may be misread, or the page was added up wrongly.`],
  ];

  const save = () => {
    if (terms === null) return dueRef.current?.scrollIntoView({ block: "center" });
    onSave(bills.map((v) => {
      const note = notes.filter((n) => n.row === v.r.id).map((n) => n.text.trim()).filter(Boolean).join(" / ").slice(0, 600);
      return { shopName: nameOf(v.r.shop), number: numbers[v.i], amount: v.m.baki ?? 0, dueDate: v.due, uncertain: v.open, ...(v.m.paid ? { paid: v.m.paid } : {}), khataDate: v.r.date, ...(v.m.balance === null ? {} : { khataBalance: v.m.balance }), ...(note ? { note } : {}) };
    }), { payments: pays.map((v) => ({ shop: nameOf(v.r.shop), amount: v.m.paid!, date: v.r.date })), notes: notes.filter((n) => n.text.trim() && !bills.some((v) => v.r.id === n.row)).map((n) => [n.name, n.text].filter(Boolean).join(": ")) });
  };

  return (
    <div className="mt-5 grid gap-6 xl:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]" data-khata-review>
      <div className="min-w-0">
        <a href={photo} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-xl border border-hairline bg-[#f3f7f5] xl:sticky xl:top-24">
          {/* The photo stays in this browser tab; it is not stored on our server. */}
          <img src={photo} alt="The khata page you chose" className="mx-auto max-h-[26rem] w-full object-contain xl:max-h-[70vh]" />
          <span className="block border-t border-hairline bg-surface px-3 py-2.5 text-center text-sm font-semibold text-vault-gold">Open the photo large</span>
        </a>
      </div>
      <div className="min-w-0">
        <h3 className="text-[1.1rem] font-bold">{page.title || "Your khata page"}</h3>
        <ul className="mt-2 grid gap-1.5" role="status">
          {checks.map(([ok, text]) => <li key={text} className={`flex items-start gap-2 text-[0.95rem] ${ok ? "text-[#1d5b2c]" : "text-[#6b4a00]"}`}><Icon name={ok ? "check" : "alert"} className="mt-0.5 h-[18px] w-[18px] shrink-0" /><span>{text}</span></li>)}
        </ul>

        {noShop && (
          <form className="mt-4 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); const name = cleanShopName(one); if (name) { setCompared(false); setRows((rs) => rs.map((r) => (r.shop.trim() ? r : { ...r, shop: name }))); } }}>
            <label className="min-w-0 flex-1 text-sm font-medium sm:max-w-xs">Whose page is this?<input className={inputCls + box + " mt-1"} list="khata-shops" value={one} onChange={(e) => setOne(e.target.value)} placeholder="Shop name for rows without one" /></label>
            <button type="submit" className={ghostBtn + " min-h-11"} disabled={!one.trim()}>Use for these rows</button>
          </form>
        )}

        <fieldset ref={dueRef} className={`mt-4 rounded-xl border-2 px-4 pb-4 pt-3 ${terms === null ? "border-[#ecd894] bg-[#fdf9ec]" : "border-hairline"}`}>
          <legend className="sr-only">When should these bills be paid?</legend>
          <p className="font-semibold">When should these bills be paid?</p>
          <p className="text-sm text-vault-muted">The khata has the day of the bill, not the day it is due. Count from the khata date.</p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {TERMS.map(([d, name]) => <button key={d} type="button" aria-pressed={terms === d} onClick={() => setTerms(d)} className={`min-h-11 rounded-lg border px-4 text-sm font-semibold transition-colors ${terms === d ? "border-vault-gold bg-vault-gold text-white" : "border-hairline bg-surface hover:border-vault-gold"}`}>{name}</button>)}
          </div>
        </fieldset>

        <datalist id="khata-shops">{shops.slice(0, 1000).map((s) => <option key={s} value={s} />)}</datalist>
        <div className="mt-5">
          <div aria-hidden="true" className="hidden gap-2 px-3 pb-1.5 text-xs font-semibold text-vault-muted lg:grid lg:grid-cols-[9.5rem_minmax(0,1fr)_6rem_6rem_6rem]"><span>Date</span><span>Shop</span><span>Baki ৳</span><span>Paid ৳</span><span>Balance ৳</span></div>
          <ul className="divide-y divide-hairline rounded-xl border border-hairline">
            {bills.map((v) => {
              const { r } = v, amount = (key: "baki" | "paid" | "balance", name: string) => (
                <label className={label}><span>{name}</span><input className={`${inputCls}${box} mt-1 tabular-nums lg:mt-0`} inputMode="numeric" value={r[key]} onChange={(e) => set(r.id, { [key]: takaDigits(e.target.value) }, key)} aria-label={`${name}, row ${v.i + 1}`} /></label>);
              const note = notes.filter((n) => n.row === r.id);
              return (
                <li key={r.id} className={`p-3 ${v.open ? "bg-[#fdf9ec]" : ""}`}>
                  <div className="grid grid-cols-3 gap-2 lg:grid-cols-[9.5rem_minmax(0,1fr)_6rem_6rem_6rem]">
                    <label className={label + " col-span-3 min-[480px]:col-span-1"}><span>Date in the khata</span><DateInput className={inputCls + box + " mt-1 lg:mt-0"} value={r.date} onChange={(d) => set(r.id, { date: d }, "date")} ariaLabel={`Date, row ${v.i + 1}`} quiet /></label>
                    <label className={label + " col-span-3 min-[480px]:col-span-2 lg:col-span-1"}><span>Shop</span><input className={inputCls + box + " mt-1 lg:mt-0"} list="khata-shops" value={r.shop} onChange={(e) => set(r.id, { shop: e.target.value, newShop: false }, "shop")} aria-label={`Shop, row ${v.i + 1}`} /></label>
                    {amount("baki", "Baki ৳")}{amount("paid", "Paid ৳")}{amount("balance", "Balance ৳")}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
                    {v.near.length > 0 ? null : known.has(sameName(r.shop)) ? <Chip tone="ok">In your list</Chip> : r.shop.trim() ? <Chip tone="info">New shop</Chip> : null}
                    {v.due && <span className="text-vault-muted">Due {formatDateBD(v.due)}</span>}
                    {!v.open && sums[v.i].state === "adds_up" && <span className="inline-flex items-center gap-1 text-[#1d5b2c]"><Icon name="check" className="h-4 w-4" />Adds up</span>}
                    {note.map((n) => <span key={n.text} className="min-w-0 text-vault-ink [overflow-wrap:anywhere]"><span className="text-vault-muted">Note:</span> {n.text}</span>)}
                    <button type="button" onClick={() => remove(r.id)} className={small + " ml-auto text-vault-muted hover:text-vault-ink"} aria-label={`Leave out row ${v.i + 1}`}>Leave out</button>
                  </div>
                  {(r.billNo || r.unsure.includes("billNo") || v.again) && (
                    <label className="mt-2 flex flex-wrap items-center gap-2 text-sm text-vault-muted">Bill number<input className={inputCls + box + " !w-40"} value={r.billNo} maxLength={40} placeholder="Made for you" onChange={(e) => set(r.id, { billNo: e.target.value }, "billNo")} aria-label={`Bill number, row ${v.i + 1}`} /></label>)}
                  {v.near.length > 0 && (
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-[#6b4a00]"><span>Is this a shop you already have?</span>
                      {v.near.map((s) => <button key={s} type="button" className={ghostBtn + " min-h-11 !px-3"} onClick={() => set(r.id, { shop: s, seen: r.seen }, "shop")}>Yes, {s}</button>)}
                      <button type="button" className={ghostBtn + " min-h-11 !px-3"} onClick={() => set(r.id, { newShop: true, seen: r.seen }, "shop")}>No, a new shop</button></div>)}
                  {(v.must.length > 0 || (v.look.length > 0 && !r.seen)) && (
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-[#6b4a00]">
                      <p className="min-w-0 flex-1 basis-60">{v.must.length > 0 ? `Please fix: ${v.must.join(", ")}.` : `Look at the photo: ${v.look.join(", ")}.`}</p>
                      {v.again && !r.billNo.trim() && <button type="button" onClick={() => set(r.id, { second: true })} className={ghostBtn + " min-h-11 !px-3"}>It is a second bill</button>}
                      {v.must.length === 0 && <button type="button" onClick={() => set(r.id, { seen: true })} className={ghostBtn + " min-h-11 !px-3"}>I looked, this is what it says</button>}
                    </div>)}
                </li>);
            })}
          </ul>
        </div>

        {pays.length > 0 && (
          <div className="mt-5 rounded-xl bg-[#eef6f0] px-4 py-3">
            <h4 className="font-semibold">Lines with only a payment</h4>
            <p className="text-sm text-vault-muted">These are not bills. After saving, you can write them down in Payments for the owner to check.</p>
            <ul className="mt-1.5 text-[0.95rem]">{pays.map((v) => <li key={v.r.id} className="flex flex-wrap items-center gap-x-3"><b className="font-semibold tabular-nums">{formatTaka(v.m.paid!)}</b><span>{v.r.shop || "no shop name"}{v.r.date ? `, ${formatDateBD(v.r.date)}` : ""}</span><button type="button" onClick={() => set(v.r.id, { payOnly: false })} className={small + " text-vault-gold hover:text-vault-goldsoft"}>It is a bill</button><button type="button" onClick={() => remove(v.r.id)} className={small + " text-vault-muted hover:text-vault-ink"}>Leave out</button></li>)}</ul>
          </div>
        )}

        {notes.length > 0 && (
          <div className="mt-5">
            <h4 className="font-semibold">Notes on the page</h4>
            <p className="text-sm text-vault-muted">Check the words against the photo. A note stays with its bill; it is not a promise or a complaint.</p>
            <ul className="mt-2 divide-y divide-hairline rounded-xl border border-hairline">
              {notes.map((n, k) => (
                <li key={k} className="grid gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_14rem]">
                  <input className={inputCls + box} value={n.text} maxLength={300} onChange={(e) => setNotes((ns) => ns.map((x, j) => (j === k ? { ...x, text: e.target.value } : x)))} aria-label={`Note ${k + 1}`} />
                  <select className={inputCls + box} value={bills.some((v) => v.r.id === n.row) ? n.row! : ""} onChange={(e) => setNotes((ns) => ns.map((x, j) => (j === k ? { ...x, row: e.target.value === "" ? null : Number(e.target.value) } : x)))} aria-label={`Which bill is note ${k + 1} about?`}>
                    <option value="">{n.name ? `${n.name}: choose the bill` : "Not about one bill"}</option>
                    {bills.map((v) => <option key={v.r.id} value={v.r.id}>{v.r.shop || `Row ${v.i + 1}`}{v.m.baki ? `, ${formatTaka(v.m.baki)}` : ""}</option>)}
                  </select>
                </li>))}
            </ul>
          </div>
        )}

        <div className="mt-5 border-t border-hairline pt-4">
          <p><b className="font-semibold">{bills.length} bill{bills.length === 1 ? "" : "s"}, {formatTaka(billed)}.</b>{paid > 0 && <> {formatTaka(paid)} is written as already paid: it goes to the owner to confirm. Then the shops owe {formatTaka(billed - paid)}.</>}</p>
          {!proved && bills.length > 0 && (
            <label className="mt-3 flex min-h-11 cursor-pointer items-start gap-3 rounded-lg bg-[#fdf9ec] px-3 py-2.5 text-[0.95rem]"><input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-[#0b7a54]" checked={compared} onChange={(e) => setCompared(e.target.checked)} /><span>I compared every row with the photo. The page cannot prove these numbers by itself.</span></label>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
            <button type="button" onClick={save} disabled={busy || !ready} className={goldBtn + " min-h-11 w-full sm:w-auto"}>{busy ? "Saving…" : "Confirm — save to the ledger"}</button>
            <p className="max-w-xl text-sm text-vault-muted" role="status">{open > 0 ? `${open} row${open === 1 ? "" : "s"} still to check.` : terms === null ? "Choose when the bills should be paid." : !proved && !compared ? "Tick the box once you have compared the rows." : "Nothing is in the ledger until you press this."}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
