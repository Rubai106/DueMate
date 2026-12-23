"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { sheetRowsToDraftRows, parseCsvText, rowProblems, detectColumnMap, columnLabels, type DraftRow, type ColumnMap, type ImportColumn } from "@/lib/importRows";
import { formatTaka, parseTakaInput } from "@/lib/format";
import { workbookToAoa, assertImportFileSize, assertAoaWithinLimits, ImportGuardError, IMPORT_LIMITS } from "@/lib/spreadsheetGuard";
// v0.16.0, P2 batch, audit J-P2-02: the input + button atoms
// live in the shared module now — this file used to carry its
// own copies.
import { inputCls, goldBtn, ghostBtn } from "@/lib/ui";
import { formatDateBD } from "@/lib/dates";
import { isISODate } from "@/lib/date-input";
import { moneyCls, tableCls, tdCls, thCls } from "./dashboard/kit";
import DateInput from "./DateInput";
import { csrfHeaders } from "@/lib/csrf-client";


// A row flagged when it was read stays in the editable list even after it
// is fixed, so it does not jump away while being typed in.
type Row = DraftRow & { flagged?: boolean };
const tag = (rs: DraftRow[]): Row[] => rs.map((r) => ({ ...r, flagged: r.uncertain }));

const cell = "block min-w-0 text-xs font-medium text-vault-muted", control = " mt-1 min-h-11 font-normal";

export default function ImportPanel() {
 const router = useRouter();
 const file = useRef<HTMLInputElement>(null);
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
 function remap(key: ImportColumn | "phone", col: number) {
 if (!raw || !map) return;
 const next = { ...map, [key]: key === "phone" && col < 0 ? undefined : col };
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
 const data = await res.json().catch(() => ({}));
 setBusy("");
 if (!res.ok) {
 setMsg(data.error ?? "Could not read that photo. Nothing was saved.");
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
 if (rows.length === 0) setMsg("No rows in that CSV. Use the template: shop name, invoice number, amount, due date, mobile number.");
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
 if (rows.length === 0) setMsg("No rows in that sheet (first sheet is read). Use the template: shop name, invoice number, amount, due date, mobile number.");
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
 rs!.map((r, j) => (j === i ? { ...r, [field]: field === "amount" ? parseTakaInput(value) : value, uncertain: false } : r))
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
 rows: rows.map(({ shopName, number, amount, dueDate, phone, uncertain }) => ({ shopName, number, amount, dueDate, ...(phone ? { phone } : {}), uncertain })),
 sourceKind: source.kind,
 sourceName: source.name,
 }),
 });
 } catch {
 setBusy("");
 setMsg("Could not reach the server — check the connection and try again. Nothing was saved.");
 return;
 }
 const data = await res.json().catch(() => ({}));
 setBusy("");
 if (res.ok) {
 const warnings = (data.warnings ?? []) as string[];
 const notImported = (data.outcomes ?? []).filter((o: Outcome) => o.outcome !== "created").length;
 setMsg(
 `Saved ${data.created} invoice${data.created === 1 ? "" : "s"}` +
 (notImported ? `; ${notImported} row${notImported === 1 ? " was" : "s were"} not imported — see the list below.` : ".") +
 (warnings.length ? ` ${warnings.length} new shop${warnings.length === 1 ? "" : "s"} created without a mobile number. Add it on the shop page before you call or send a link.` : "")
 );
 setResult({ batchId: data.batchId, created: data.created, outcomes: data.outcomes ?? [] });
 setRows(null);
 setRaw(null);
 router.refresh();
 } else {
 setMsg(data.error ?? "Save failed — nothing was saved.");
 }
 }

 const reviewing = Boolean(rows && rows.length > 0);
 const notImported = result?.outcomes.filter((o) => o.outcome !== "created") ?? [];
 function discard() { setRows(null); setRaw(null); setMap(null); setResult(null); setMsg(null); }

 // v0.28.0: one of three equal task cards until a file is read; then it takes
 // the full width, because checking rows needs a table. `peer` lets the two
 // form cards beside it reflow (app/dashboard/add-records/page.tsx).
 return (
 <section aria-labelledby="import-h" data-wide={reviewing || notImported.length > 0} className="peer min-w-0 scroll-mt-4 rounded-xl border border-hairline bg-surface shadow-card md:col-span-6 xl:col-span-2 data-[wide=true]:xl:col-span-6">
 <h2 id="import-h" className="border-b border-hairline px-4 py-3 text-[0.95rem] font-semibold">Import a list or khata photo</h2>
 <div className="p-4">
 <p className="text-sm">Photograph the khata or upload a CSV / spreadsheet. Nothing is saved until you confirm.</p>
 <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
 {/* A real button: the old label could not be reached with a keyboard. */}
 <button type="button" onClick={() => file.current?.click()} disabled={busy !== ""} className={(reviewing ? ghostBtn : goldBtn) + " min-h-11"}>
 {busy === "ocr" ? "Reading the photo…" : busy === "csv" ? "Reading CSV…" : busy === "xlsx" ? "Reading spreadsheet…" : reviewing ? "Choose another file" : "Choose a file or photo"}
 </button>
 <input
 ref={file}
 type="file"
 accept="image/*,.csv,.xlsx,.xls"
 className="hidden"
 aria-label="File or photo to import"
 onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); e.target.value = ""; }}
 />
 <a href="/api/import/template" className="inline-flex min-h-11 items-center text-sm font-semibold text-vault-gold hover:text-vault-goldsoft" download>Download the template</a>
 {reviewing && <button type="button" onClick={discard} disabled={busy !== ""} className="min-h-11 text-sm font-semibold text-vault-muted hover:text-vault-ink">Discard</button>}
 </div>
 {!reviewing && !result && (
 <dl className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 border-t border-hairline pt-4 text-xs text-vault-muted">
 <dt className="font-semibold text-vault-ink">Files</dt><dd>Photo, CSV, or the first sheet of .xlsx/.xls. Up to {Math.round(IMPORT_LIMITS.maxFileBytes / (1024 * 1024))} MB, 10,000 rows.</dd>
 <dt className="font-semibold text-vault-ink">Columns</dt><dd>Shop / customer, invoice / bill / memo no, amount / total, due date, and the shop&rsquo;s mobile number if you have it. Matched by heading; you can change the match.</dd>
 <dt className="font-semibold text-vault-ink">Dates</dt><dd>Write the due date (yyyy-mm-dd); dd/mm/yyyy is also read.</dd>
 </dl>
 )}

 {rows && rows.length > 0 && (
 <>
 <p className="mt-4 text-sm" role="status" aria-live="polite">
 <b className="font-semibold">{rows.length} row{rows.length === 1 ? "" : "s"}</b> · <b className="font-semibold tabular-nums">{formatTaka(rows.reduce((a, r) => a + (Number(r.amount) || 0), 0))}</b> in total ·{" "}
 <span className={uncertainCount ? "font-semibold text-[#6b4a00]" : ""}>{uncertainCount ? `${uncertainCount} need${uncertainCount === 1 ? "s" : ""} checking` : "none need checking"}</span>
 <span className="text-vault-muted [overflow-wrap:anywhere]"> · {source.name || source.kind}</span>
 </p>
 {map && raw && (
 <fieldset className="mt-4 grid max-w-4xl grid-cols-2 gap-3 min-[700px]:grid-cols-5">
 <legend className="mb-1 text-xs text-vault-muted">Which column is which{map.headerRow >= 0 ? " (matched from the heading row)" : " (no heading row found — classic order assumed)"}</legend>
 {(["shopName", "number", "amount", "dueDate"] as ImportColumn[]).map((key) => (
 <label key={key} className="grid gap-1 text-sm font-medium">
 {{ shopName: "Shop name", number: "Invoice number", amount: "Amount (৳)", dueDate: "Due date" }[key]}
 <select value={map[key]} onChange={(e) => remap(key, Number(e.target.value))} className={inputCls + " font-normal"}>
 {columnLabels(raw, map).map((label, i) => <option key={i} value={i}>{label}</option>)}
 </select>
 </label>
 ))}
 <label className="grid gap-1 text-sm font-medium">
 Mobile number
 <select value={map.phone ?? -1} onChange={(e) => remap("phone", Number(e.target.value))} className={inputCls + " font-normal"}>
 <option value={-1}>Not in this file</option>
 {columnLabels(raw, map).map((label, i) => <option key={i} value={i}>{label}</option>)}
 </select>
 </label>
 </fieldset>
 )}
 {rows.some((r) => r.flagged) && (
 <div className="mt-5">
 <h3 className="text-sm font-semibold">Rows to check</h3>
 <ul className="mt-2 divide-y divide-hairline rounded-lg border border-hairline">
 {rows.map((r, i) => !r.flagged ? null : (
 <li key={i} className={`p-3 ${r.uncertain ? "bg-[#fdf9ec]" : ""}`}>
 <div className="grid grid-cols-2 gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_9rem_12rem]">
 <label className={cell + " col-span-2 md:col-span-1"}>Shop<input className={inputCls + control} value={r.shopName} onChange={(e) => edit(i, "shopName", e.target.value)} aria-label="Shop" /></label>
 <label className={cell}>Invoice number<input className={inputCls + control} value={r.number} onChange={(e) => edit(i, "number", e.target.value)} aria-label="Invoice number" /></label>
 <label className={cell}>Amount ৳<input className={inputCls + control} type="number" value={r.amount || ""} onChange={(e) => edit(i, "amount", e.target.value)} aria-label="Amount" /></label>
 <label className={cell + " col-span-2 md:col-span-1"}>Due date<DateInput className={inputCls + control} value={r.dueDate} onChange={(v) => edit(i, "dueDate", v)} ariaLabel="Due date" quiet /></label>
 </div>
 <div className="mt-2 flex flex-wrap items-center gap-2">
 {r.uncertain && (
 <>
 <p className="mr-auto text-sm text-[#6b4a00]">
 Check this row against the khata
 {rowProblems(r).length ? `: ${rowProblems(r).join(", ")}.` : " — the reading may be wrong."}
 </p>
 <button type="button" onClick={() => markChecked(i)} className={ghostBtn + " min-h-11 !px-3"}>
 I checked it — looks right
 </button>
 </>
 )}
 <button type="button" onClick={() => removeRow(i)} className="min-h-11 rounded-lg px-3 text-sm font-semibold text-vault-muted hover:text-vault-ink" aria-label={`Remove row ${i + 1}`}>
 Remove row
 </button>
 </div>
 </li>
 ))}
 </ul>
 </div>
 )}
 {rows.some((r) => !r.flagged) && (
 <>
 <h3 className="mt-5 text-sm font-semibold">Rows read cleanly ({rows.filter((r) => !r.flagged).length})</h3>
 <div className="mt-2 max-h-[22rem] overflow-auto rounded-lg border border-hairline" tabIndex={0} role="region" aria-label="Rows read cleanly">
 <table className={tableCls}>
 <thead className="sticky top-0">
 <tr><th scope="col" className={thCls}>Shop</th><th scope="col" className={thCls + " hidden sm:table-cell"}>Invoice</th><th scope="col" className={thCls + " hidden sm:table-cell"}>Due</th><th scope="col" className={thCls + " text-right"}>Amount</th><th scope="col" className={thCls}><span className="sr-only">Remove</span></th></tr>
 </thead>
 <tbody>
 {rows.map((r, i) => {
 if (r.flagged) return null;
 const due = isISODate(r.dueDate) ? formatDateBD(r.dueDate) : r.dueDate;
 return (
 <tr key={i} className="[&>td]:py-1 [&>td]:align-middle">
 <td className={tdCls}>{r.shopName}<span className="block text-xs text-vault-muted sm:hidden">{r.number} · {due}</span>{map?.phone !== undefined && <span className={`block text-xs tabular-nums ${r.phone ? "text-vault-muted" : "text-[#6b4a00]"}`}>{r.phone ?? "No valid mobile number"}</span>}</td>
 <td className={tdCls + " hidden sm:table-cell"}>{r.number}</td>
 <td className={tdCls + " hidden whitespace-nowrap sm:table-cell"}>{due}</td>
 <td className={`${tdCls} whitespace-nowrap ${moneyCls}`}>{formatTaka(Number(r.amount) || 0)}</td>
 <td className={tdCls + " text-right"}><button type="button" onClick={() => removeRow(i)} className="min-h-10 px-2 text-sm font-semibold text-vault-muted hover:text-vault-ink" aria-label={`Remove row ${r.number}`}>Remove</button></td>
 </tr>
 );
 })}
 </tbody>
 </table>
 </div>
 </>
 )}
 {uncertainCount > 0 && (
 <p className="mt-4 text-sm text-[#6b4a00]" role="status">
 {uncertainCount} row{uncertainCount === 1 ? " needs" : "s need"} checking before you can save. Edit the row, tap &ldquo;I checked it&rdquo;, or remove it.
 </p>
 )}
 <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
 <button type="button" onClick={confirm} disabled={busy !== "" || uncertainCount > 0} className={goldBtn + " min-h-11 w-full sm:w-auto"}>
 {busy === "save" ? "Saving…" : "Confirm — save to the ledger"}
 </button>
 <p className="max-w-xl text-xs text-vault-muted">Not in the ledger yet. Invoice numbers already in your ledger are reported and never overwritten.</p>
 </div>
 </>
 )}
 {msg && <p className={`mt-4 rounded-lg border px-3 py-2 text-sm ${result ? "border-[#bcdcc4] bg-[#eef7f0] text-[#1d5b2c]" : "border-[#ecd894] bg-[#fdf6e2] text-[#5c4200]"}`} role={result ? "status" : "alert"}>{msg}</p>}
 {result && (
 <p className="mt-2 text-xs text-vault-muted">
 Check against your source: {result.outcomes.length} row{result.outcomes.length === 1 ? "" : "s"} sent, {result.created} imported
 ({formatTaka(result.outcomes.filter((o) => o.outcome === "created").reduce((a, o) => a + (o.amount ?? 0), 0))}).
 {result.batchId ? ` Recorded as import batch #${result.batchId}.` : ""}
 </p>
 )}
 {result && notImported.length > 0 && (
 <div className="mt-4">
 <div className="flex flex-wrap items-center justify-between gap-2">
 <h3 className="text-sm font-semibold">Not imported ({notImported.length})</h3>
 {result.batchId && (
 <a className={ghostBtn + " inline-flex min-h-11 items-center"} href={`/api/import/batches/${result.batchId}?format=csv`} download>
 Download the row report (CSV)
 </a>
 )}
 </div>
 <ul className="mt-2 max-h-[16rem] divide-y divide-hairline overflow-auto rounded-lg border border-hairline text-sm">
 {notImported.map((o) => (
 <li key={o.row} className="px-3 py-2">
 <b className="font-semibold">Row {o.row}</b>{o.number ? ` · ${o.number}` : ""}{o.shopName ? ` · ${o.shopName}` : ""} — <span className={o.outcome === "invalid" ? "text-[#6b4a00]" : "text-vault-muted"}>{o.reason}</span>
 </li>
 ))}
 </ul>
 </div>
 )}
 </div>
 </section>
 );
}
