"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

import { sheetRowsToDraftRows, parseCsvText, rowProblems, detectColumnMap, columnLabels, type DraftRow, type ColumnMap, type ImportColumn } from "@/lib/importRows";
import { formatTaka } from "@/lib/format";
import { workbookToAoa, assertImportFileSize, assertAoaWithinLimits, ImportGuardError, IMPORT_LIMITS } from "@/lib/spreadsheetGuard";
// v0.16.0, P2 batch, audit J-P2-02: the input + button atoms
// live in the shared module now — this file used to carry its
// own copies.
import { inputCls, goldBtn, ghostBtn } from "@/lib/ui";
import DateInput from "./DateInput";
import { csrfHeaders } from "@/lib/csrf-client";


// A row flagged when it was read stays in the editable list even after it
// is fixed, so it does not jump away while being typed in.
type Row = DraftRow & { flagged?: boolean };
const tag = (rs: DraftRow[]): Row[] => rs.map((r) => ({ ...r, flagged: r.uncertain }));

export default function ImportPanel() {
 const router = useRouter();
 const [rows, setRows] = useState<Row[] | null>(null);
 const [busy, setBusy] = useState("");
 const [msg, setMsg] = useState<string | null>(null);
 // v0.22.0: daily-import support — column map for CSV/XLSX, source
 // name/kind for the batch record, and the server's per-row outcomes.
 const [raw, setRaw] = useState<unknown[][] | null>(null);
 const [map, setMap] = useState<ColumnMap | null>(null);
 const [source, setSource] = useState<{ kind: "csv" | "xlsx" | "photo" | "manual"; name: string }>({ kind: "manual", name: "" });
 type Outcome = { row: number; shopName: string; number: string; amount: number | null; dueDate: string; outcome: string; reason: string };
 const [result, setResult] = useState<{ batchId?: number; created: number; outcomes: Outcome[] } | null>(null);

 function loadSheet(aoa: unknown[][], kind: "csv" | "xlsx", name: string) {
 const m = detectColumnMap(aoa);
 setRaw(aoa);
 setMap(m);
 setSource({ kind, name });
 setResult(null);
 const parsed = tag(sheetRowsToDraftRows(aoa, m));
 setRows(parsed.length ? parsed : null);
 return parsed;
 }
 function remap(key: ImportColumn, col: number) {
 if (!raw || !map) return;
 const next = { ...map, [key]: col };
 setMap(next);
 const parsed = tag(sheetRowsToDraftRows(raw, next));
 setRows(parsed.length ? parsed : null);
 setMsg("Columns changed — the rows were read again. Any edits you made were reset.");
 }

 async function runOcr(file: File) {
 setBusy("ocr");
 setMsg(null);
 const fd = new FormData();
 fd.append("photo", file);
 let res: Response;
 try {
 res = await fetch("/api/import/ocr", { headers: csrfHeaders(), method: "POST", body: fd });
 } catch {
 setBusy("");
 setMsg("Could not reach the server — check the connection and try again. Nothing was saved.");
 return;
 }
 const data = await res.json();
 setBusy("");
 if (!res.ok) {
 setMsg(data.error ?? "OCR failed");
 return;
 }
 setRows(tag(data.rows));
 setRaw(null);
 setMap(null);
 setSource({ kind: "photo", name: file.name });
 setResult(null);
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
 let text: string;
 try {
 assertImportFileSize(file.size);
 text = await file.text();
 } catch (e) {
 setBusy("");
 setMsg(e instanceof ImportGuardError ? e.message : "Could not read that file — try again.");
 return;
 }
 const aoa = parseCsvText(text);
 try {
 assertAoaWithinLimits(aoa);
 } catch (e) {
 setBusy("");
 setMsg(e instanceof ImportGuardError ? e.message : "Could not read that file — try again.");
 return;
 }
 const rows = loadSheet(aoa, "csv", file.name);
 setBusy("");
 if (rows.length === 0) setMsg("No rows in that CSV. Use the template: shop name, invoice number, amount, due date.");
 }

 // Spreadsheet import (.xlsx / .xls): first sheet only, same columns and
 // same confirm gate as CSV. SheetJS is loaded on demand so the import
 // page stays light until a spreadsheet is actually chosen. Parsing is
 // bounded by lib/spreadsheetGuard.ts (v0.22.1): file-size, zip-bomb,
 // row and column caps are checked before/while the parser runs, and
 // the parser itself is SheetJS 0.20.3 (the npm xlsx@0.18.5 copy is
 // vulnerable to CVE-2023-30533 / CVE-2024-22363 and is not used).
 async function runXlsx(file: File) {
 setBusy("xlsx");
 setMsg(null);
 try {
 assertImportFileSize(file.size);
 const XLSX = await import("xlsx");
 const aoa = workbookToAoa(XLSX, new Uint8Array(await file.arrayBuffer()));
 const rows = loadSheet(aoa, "xlsx", file.name);
 setBusy("");
 if (rows.length === 0) setMsg("No rows in that sheet (first sheet is read). Use the template: shop name, invoice number, amount, due date.");
 } catch (e) {
 setBusy("");
 setMsg(e instanceof ImportGuardError ? e.message : "Could not read that spreadsheet. Try a .xlsx or .xls file with one header row.");
 }
 }

 function handleFile(file: File) {
 if (/\.xlsx?$/i.test(file.name)) runXlsx(file);
 else if (/\.csv$/i.test(file.name) || file.type === "text/csv") runCsv(file);
 else runOcr(file);
 }

 // v0.21.2 (final audit B6): an uncertain row needs a human decision.
 function markChecked(i: number) {
 setRows((rs) => rs!.map((r, j) => (j === i ? { ...r, uncertain: false } : r)));
 }
 function removeRow(i: number) {
 setRows((rs) => {
 const next = rs!.filter((_, j) => j !== i);
 return next.length ? next : null;
 });
 }
 const uncertainCount = rows ? rows.filter((r) => r.uncertain).length : 0;

 function edit(i: number, field: keyof DraftRow, value: string) {
 setRows((rs) =>
 rs!.map((r, j) => (j === i ? { ...r, [field]: field === "amount" ? Number(value) : value, uncertain: false } : r))
 );
 }

 async function confirm() {
 if (!rows) return;
 setBusy("save");
 setMsg(null);
 // v0.12.0, §16 items 17 + 18: a failed batch saves nothing — say
 // so plainly — and every skipped row's reason is shown, not just a
 // count. A network failure is a message, never a silent reset.
 let res: Response;
 try {
 res = await fetch("/api/import/confirm", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({
 rows: rows.map(({ shopName, number, amount, dueDate, uncertain }) => ({ shopName, number, amount, dueDate, uncertain })),
 sourceKind: source.kind,
 sourceName: source.name,
 }),
 });
 } catch {
 setBusy("");
 setMsg("Could not reach the server — check the connection and try again. Nothing was saved.");
 return;
 }
 const data = await res.json();
 setBusy("");
 if (res.ok) {
 const warnings = (data.warnings ?? []) as string[];
 const notImported = (data.outcomes ?? []).filter((o: Outcome) => o.outcome !== "created").length;
 setMsg(
 `Saved ${data.created} invoice${data.created === 1 ? "" : "s"}` +
 (notImported ? `; ${notImported} row${notImported === 1 ? " was" : "s were"} not imported — see the list below.` : ".") +
 (warnings.length ? ` ${warnings.length} new shop${warnings.length === 1 ? "" : "s"} created without a phone number.` : "")
 );
 setResult({ batchId: data.batchId, created: data.created, outcomes: data.outcomes ?? [] });
 setRows(null);
 setRaw(null);
 router.refresh();
 } else {
 setMsg(data.error ?? "Save failed — nothing was saved.");
 }
 }

 return (
 <div className="rounded-2xl border border-[rgba(169,178,204,0.18)] bg-vault-panel p-5 text-left sm:p-6">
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
 </div>
 <p className="mt-3 text-xs leading-relaxed text-vault-muted">
 CSV or the first sheet of a .xlsx/.xls export from your accounting software (up to {Math.round(IMPORT_LIMITS.maxFileBytes / (1024 * 1024))} MB, 10,000 rows). Columns are matched by their
 headings (shop / customer, invoice / bill / memo no, amount / total, due date) — change the match below if
 needed. Write the due date (yyyy-mm-dd); dd/mm/yyyy is also read. Nothing is saved until you confirm.{" "}
 <a href="/api/import/template" className="font-semibold text-vault-gold hover:text-vault-goldsoft" download>
 Download the template
 </a>
 </p>

 {rows && rows.length > 0 && (
 <>
 <div className="mt-5 grid grid-cols-2 gap-2 text-sm min-[700px]:grid-cols-4" role="status" aria-live="polite">
 <div className="rounded-lg border border-[rgba(169,178,204,0.18)] px-3 py-2"><span className="block text-xs text-vault-muted">Rows read</span><b>{rows.length}</b></div>
 <div className="rounded-lg border border-[rgba(169,178,204,0.18)] px-3 py-2"><span className="block text-xs text-vault-muted">Need checking</span><b className={uncertainCount ? "text-amber-300" : ""}>{uncertainCount}</b></div>
 <div className="rounded-lg border border-[rgba(169,178,204,0.18)] px-3 py-2"><span className="block text-xs text-vault-muted">Total in file</span><b>{formatTaka(rows.reduce((a, r) => a + (Number(r.amount) || 0), 0))}</b></div>
 <div className="rounded-lg border border-[rgba(169,178,204,0.18)] px-3 py-2"><span className="block text-xs text-vault-muted">Source</span><b className="block truncate">{source.name || source.kind}</b></div>
 </div>
 {map && raw && (
 <fieldset className="mt-4 grid grid-cols-2 gap-2 min-[700px]:grid-cols-4">
 <legend className="mb-1 text-xs text-vault-muted">Which column is which{map.headerRow >= 0 ? " (matched from the heading row)" : " (no heading row found — classic order assumed)"}</legend>
 {(["shopName", "number", "amount", "dueDate"] as ImportColumn[]).map((key) => (
 <label key={key} className="grid gap-1 text-xs text-vault-muted">
 {{ shopName: "Shop name", number: "Invoice number", amount: "Amount (৳)", dueDate: "Due date" }[key]}
 <select value={map[key]} onChange={(e) => remap(key, Number(e.target.value))} className={inputCls}>
 {columnLabels(raw, map).map((label, i) => <option key={i} value={i}>{label}</option>)}
 </select>
 </label>
 ))}
 </fieldset>
 )}
 {rows.some((r) => r.flagged) && <h3 className="mt-5 text-sm font-semibold">Rows to check</h3>}
 <div className="mt-2 space-y-2">
 {rows.map((r, i) => !r.flagged ? null : (
 <div
 key={i}
 className={`grid grid-cols-2 items-center gap-2 sm:grid-cols-[minmax(0,1fr)_92px_96px_128px] rounded-xl border p-2 ${
 r.uncertain ? "border-amber-400/60 bg-amber-400/5" : "border-[rgba(169,178,204,0.18)]"
 }`}
 >
 <input className={inputCls} value={r.shopName} onChange={(e) => edit(i, "shopName", e.target.value)} aria-label="Shop" />
 <input className={inputCls} value={r.number} onChange={(e) => edit(i, "number", e.target.value)} aria-label="Invoice number" />
 <input className={inputCls} type="number" value={r.amount || ""} onChange={(e) => edit(i, "amount", e.target.value)} aria-label="Amount" />
 <DateInput className={inputCls} value={r.dueDate} onChange={(v) => edit(i, "dueDate", v)} ariaLabel="Due date" />
 <div className="col-span-2 flex flex-wrap items-center gap-2 sm:col-span-4">
 {r.uncertain && (
 <>
 <p className="text-xs text-amber-300">
 Check this row against the khata
 {rowProblems(r).length ? `: ${rowProblems(r).join(", ")}.` : " — the reading may be wrong."}
 </p>
 <button type="button" onClick={() => markChecked(i)} className={`${ghostBtn} !min-h-[2.25rem] !py-1 text-xs`}>
 I checked it — looks right
 </button>
 </>
 )}
 <button type="button" onClick={() => removeRow(i)} className={`${ghostBtn} !min-h-[2.25rem] !py-1 text-xs`} aria-label={`Remove row ${i + 1}`}>
 Remove row
 </button>
 </div>
 </div>
 ))}
 </div>
 {rows.some((r) => !r.flagged) && (
 <>
 <h3 className="mt-5 text-sm font-semibold">Rows read cleanly ({rows.filter((r) => !r.flagged).length})</h3>
 <div className="mt-2 max-h-[22rem] overflow-auto rounded-lg border border-[rgba(169,178,204,0.18)]">
 <table className="w-full min-w-[520px] text-left text-sm">
 <thead className="sticky top-0 bg-vault-panel text-xs text-vault-muted">
 <tr><th scope="col" className="px-3 py-2">Shop</th><th scope="col" className="px-3 py-2">Invoice</th><th scope="col" className="px-3 py-2 text-right">Amount</th><th scope="col" className="px-3 py-2">Due</th><th scope="col" className="px-3 py-2"><span className="sr-only">Remove</span></th></tr>
 </thead>
 <tbody>
 {rows.map((r, i) => r.flagged ? null : (
 <tr key={i} className="border-t border-[rgba(169,178,204,0.1)]">
 <td className="px-3 py-1.5">{r.shopName}</td>
 <td className="px-3 py-1.5 font-mono text-xs">{r.number}</td>
 <td className="px-3 py-1.5 text-right tabular-nums">{formatTaka(Number(r.amount) || 0)}</td>
 <td className="px-3 py-1.5 tabular-nums">{r.dueDate}</td>
 <td className="px-3 py-1.5 text-right"><button type="button" onClick={() => removeRow(i)} className="min-h-[2rem] px-2 text-xs text-vault-muted hover:text-vault-ink" aria-label={`Remove row ${r.number}`}>Remove</button></td>
 </tr>
 ))}
 </tbody>
 </table>
 </div>
 </>
 )}
 <p className="mt-3 text-xs text-vault-muted">Only confirmed rows count. Nothing above is in the ledger yet. Invoice numbers already in your ledger are reported and never overwritten.</p>
 {uncertainCount > 0 && (
 <p className="mt-2 text-sm text-amber-300" role="status">
 {uncertainCount} row{uncertainCount === 1 ? " needs" : "s need"} checking before you can save. Edit the row, tap &ldquo;I checked it&rdquo;, or remove it.
 </p>
 )}
 <button onClick={confirm} disabled={busy !== "" || uncertainCount > 0} className={`${goldBtn} mt-4 w-full`}>
 {busy === "save" ? "Saving…" : "Confirm — save to the ledger"}
 </button>
 </>
 )}
 {msg && <p className="mt-3 text-sm leading-relaxed text-vault-ink/70" role="status">{msg}</p>}
 {result && result.outcomes.some((o) => o.outcome !== "created") && (
 <div className="mt-4">
 <div className="flex flex-wrap items-center justify-between gap-2">
 <h3 className="text-sm font-semibold">Not imported ({result.outcomes.filter((o) => o.outcome !== "created").length})</h3>
 {result.batchId && (
 <a className={`${ghostBtn} !min-h-[2.25rem] !py-1 text-xs`} href={`/api/import/batches/${result.batchId}?format=csv`} download>
 Download the row report (CSV)
 </a>
 )}
 </div>
 <ul className="mt-2 max-h-[16rem] space-y-1 overflow-auto text-sm">
 {result.outcomes.filter((o) => o.outcome !== "created").map((o) => (
 <li key={o.row} className="rounded border border-[rgba(169,178,204,0.12)] px-3 py-1.5">
 <b>Row {o.row}</b>{o.number ? ` · ${o.number}` : ""}{o.shopName ? ` · ${o.shopName}` : ""} — <span className={o.outcome === "invalid" ? "text-amber-300" : "text-vault-muted"}>{o.reason}</span>
 </li>
 ))}
 </ul>
 </div>
 )}
 {result && (
 <p className="mt-3 text-xs text-vault-muted">
 Reconcile with your source: {result.outcomes.length} row(s) sent, {result.created} imported
 ({formatTaka(result.outcomes.filter((o) => o.outcome === "created").reduce((a, o) => a + (o.amount ?? 0), 0))}).
 {result.batchId ? ` Recorded as import batch #${result.batchId}.` : ""}
 </p>
 )}
 </div>
 );
}
