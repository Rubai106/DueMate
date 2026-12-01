"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

import { sheetRowsToDraftRows, parseCsvText, type DraftRow } from "@/lib/importRows";

const inputCls =
  "w-full min-w-0 rounded-lg bg-white/5 border border-white/15 px-2 py-1.5 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-gold";
const goldBtn =
  "rounded-lg bg-gold px-5 py-2.5 text-sm font-bold text-[#231600] transition-colors hover:bg-gold-soft disabled:opacity-50";
const ghostBtn =
  "rounded-lg border border-white/20 px-5 py-2.5 text-sm font-semibold text-white/80 transition-colors hover:border-gold hover:text-white disabled:opacity-50";

export default function ImportPanel() {
  const router = useRouter();
  const [rows, setRows] = useState<DraftRow[] | null>(null);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  async function runOcr(file: File) {
    setBusy("ocr");
    setMsg(null);
    const fd = new FormData();
    fd.append("photo", file);
    const res = await fetch("/api/import/ocr", { method: "POST", body: fd });
    const data = await res.json();
    setBusy("");
    if (!res.ok) {
      setMsg(data.error ?? "OCR failed");
      return;
    }
    setRows(data.rows);
    if (data.rows.length === 0) setMsg("No ledger rows found in that photo. Try a clearer, straight-on shot.");
  }

  // CSV import: same confirm gate as OCR rows — nothing is saved until the
  // human confirms. Expected columns: shop, invoice number, amount, due date
  // (yyyy-mm-dd). A header row is detected and skipped. Parsing is the
  // shared RFC4180 parser in lib/importRows.ts (parseCsvText) — quoted
  // fields may contain commas, newlines and doubled quotes — and column
  // handling is shared with spreadsheets in the same module.
  async function runCsv(file: File) {
    setBusy("csv");
    setMsg(null);
    const text = await file.text();
    const rows = sheetRowsToDraftRows(parseCsvText(text));
    setBusy("");
    setRows(rows);
    if (rows.length === 0) setMsg("No usable rows in that CSV. Need: shop, invoice number, amount, due date.");
  }

  // Spreadsheet import (.xlsx / .xls): first sheet only, same columns and
  // same confirm gate as CSV. SheetJS is loaded on demand so the import
  // page stays light until a spreadsheet is actually chosen.
  async function runXlsx(file: File) {
    setBusy("xlsx");
    setMsg(null);
    try {
      const XLSX = await import("xlsx");
      const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const ws = wb.Sheets[wb.SheetNames[0]];
      if (!ws) {
        setMsg("That spreadsheet has no sheets to read.");
        setBusy("");
        return;
      }
      const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" }) as unknown[][];
      const rows = sheetRowsToDraftRows(aoa);
      setBusy("");
      setRows(rows);
      if (rows.length === 0) setMsg("No usable rows in that sheet. Need: shop, invoice number, amount, due date (first sheet).");
    } catch {
      setBusy("");
      setMsg("Could not read that spreadsheet. Try a .xlsx or .xls file with one header row.");
    }
  }

  function handleFile(file: File) {
    if (/\.xlsx?$/i.test(file.name)) runXlsx(file);
    else if (/\.csv$/i.test(file.name) || file.type === "text/csv") runCsv(file);
    else runOcr(file);
  }

  async function useSample() {
    const blob = await (await fetch("/sample-khata.png")).blob();
    runOcr(new File([blob], "sample-khata.png", { type: "image/png" }));
  }

  function edit(i: number, field: keyof DraftRow, value: string) {
    setRows((rs) =>
      rs!.map((r, j) => (j === i ? { ...r, [field]: field === "amount" ? Number(value) : value, uncertain: false } : r))
    );
  }

  async function confirm() {
    if (!rows) return;
    setBusy("save");
    const res = await fetch("/api/import/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rows }),
    });
    const data = await res.json();
    setBusy("");
    if (res.ok) {
      setMsg(`Saved ${data.created} invoice${data.created === 1 ? "" : "s"}${data.skipped?.length ? ` · skipped ${data.skipped.join(", ")}` : ""}.`);
      setRows(null);
      router.refresh();
    } else {
      setMsg(data.error ?? "Save failed");
    }
  }

  return (
    <div className="rounded-3xl border border-white/12 bg-navy-900/70 p-5 text-left shadow-[0_30px_60px_-30px_rgba(0,0,0,0.8)] backdrop-blur-md sm:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <label className={`${goldBtn} cursor-pointer`}>
          {busy === "ocr" ? "Reading…" : busy === "csv" ? "Reading CSV…" : busy === "xlsx" ? "Reading spreadsheet…" : "Photograph the khata or upload a CSV / spreadsheet"}
          <input
            type="file"
            accept="image/*,.csv,.xlsx,.xls"
            className="hidden"
            onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])}
          />
        </label>
        <button onClick={useSample} disabled={busy !== ""} className={ghostBtn}>
          Use the sample khata
        </button>
      </div>
      <p className="mt-3 text-xs text-white/40">Columns: shop, invoice number, amount, due date (yyyy-mm-dd) — CSV or first sheet of a .xlsx/.xls file. Same confirm step as a photo — nothing is saved until you confirm.</p>

      {rows && rows.length > 0 && (
        <>
          <div className="mt-5 space-y-2">
            {rows.map((r, i) => (
              <div
                key={i}
                className={`grid grid-cols-2 items-center gap-2 sm:grid-cols-[minmax(0,1fr)_92px_96px_128px] rounded-xl border p-2 ${
                  r.uncertain ? "border-amber-400/60 bg-amber-400/5" : "border-white/10"
                }`}
              >
                <input className={inputCls} value={r.shopName} onChange={(e) => edit(i, "shopName", e.target.value)} aria-label="Shop" />
                <input className={inputCls} value={r.number} onChange={(e) => edit(i, "number", e.target.value)} aria-label="Invoice number" />
                <input className={inputCls} type="number" value={r.amount || ""} onChange={(e) => edit(i, "amount", e.target.value)} aria-label="Amount" />
                <input className={inputCls} type="date" value={r.dueDate} onChange={(e) => edit(i, "dueDate", e.target.value)} aria-label="Due date" />
                {r.uncertain && (
                  <p className="col-span-2 text-xs text-amber-300 sm:col-span-4">Not sure — check this row ({r.confidence}% confident).</p>
                )}
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-white/40">Only confirmed rows count. Nothing above is in the ledger yet.</p>
          <button onClick={confirm} disabled={busy !== ""} className={`${goldBtn} mt-4 w-full`}>
            {busy === "save" ? "Saving…" : "Confirm — save to the ledger"}
          </button>
        </>
      )}
      {msg && <p className="mt-3 text-sm leading-relaxed text-white/70">{msg}</p>}
    </div>
  );
}
