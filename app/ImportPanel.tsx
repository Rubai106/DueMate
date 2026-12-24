"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { sheetRowsToDraftRows, parseCsvText, parsePastedRows, rowProblems, detectColumnMap, columnLabels, type DraftRow, type ColumnMap, type ImportColumn } from "@/lib/importRows";
import { formatTaka, parseTakaInput } from "@/lib/format";
import { workbookToAoa, assertImportFileSize, assertAoaWithinLimits, ImportGuardError, IMPORT_LIMITS } from "@/lib/spreadsheetGuard";
// v0.16.0, P2 batch, audit J-P2-02: the input + button atoms
// live in the shared module now — this file used to carry its
// own copies.
import { inputCls, goldBtn, ghostBtn } from "@/lib/ui";
import { formatDateBD } from "@/lib/dates";
import { isISODate } from "@/lib/date-input";
import { Disclosure, Icon, moneyCls, tableCls, tdCls, thCls } from "./dashboard/kit";
import DateInput from "./DateInput";
import { csrfHeaders } from "@/lib/csrf-client";
import KhataReview, { type KhataLeft, type KhataSaveRow } from "./KhataReview";
import type { KhataPage } from "@/lib/khata";


// A row flagged when it was read stays in the editable list even after it
// is fixed, so it does not jump away while being typed in.
type Row = DraftRow & { flagged?: boolean };
const tag = (rs: DraftRow[]): Row[] => rs.map((r) => ({ ...r, flagged: r.uncertain }));

const cell = "block min-w-0 text-xs font-medium text-vault-muted", control = " mt-1 min-h-11 font-normal";

const ACCEPT = "image/*,.csv,.xlsx,.xls";

/** The picture as it is shown and sent: upright, at most 1800 px, and drawn
 *  again, so the place and phone details inside a camera file stay behind. */
async function drawn(from: Blob, quarterTurns = 0): Promise<Blob> {
 const bmp = await createImageBitmap(from, { imageOrientation: "from-image" });
 const k = Math.min(1, 1800 / Math.max(bmp.width, bmp.height)), w = Math.round(bmp.width * k), h = Math.round(bmp.height * k), side = quarterTurns % 2 === 1;
 const c = document.createElement("canvas");
 c.width = side ? h : w; c.height = side ? w : h;
 const g = c.getContext("2d")!;
 g.translate(c.width / 2, c.height / 2); g.rotate((quarterTurns * Math.PI) / 2); g.drawImage(bmp, -w / 2, -h / 2, w, h);
 bmp.close();
 return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("no picture"))), "image/jpeg", 0.86));
}

export default function ImportPanel({ shops = [], ai = false, today = "" }: { shops?: string[]; /** May the AI read photos here? */ ai?: boolean; today?: string }) {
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
 // A photo is looked at first: where it goes is said before it is sent.
 const [photo, setPhoto] = useState<{ file: File; blob: Blob; url: string } | null>(null);
 const [page, setPage] = useState<KhataPage | null>(null);
 const [khata, setKhata] = useState<{ rows: KhataSaveRow[]; left: KhataLeft } | null>(null);
 const url = photo?.url;
 useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
 async function showPhoto(file: File, from: Blob = file, turns = 0) {
 setMsg(null); setResult(null); setKhata(null); setBusy("photo");
 try {
 const blob = await drawn(from, turns);
 setRows(null); setRaw(null); setMap(null); setPage(null);
 setPhoto({ file, blob, url: URL.createObjectURL(blob) });
 } catch { setMsg("This browser cannot open that picture. Save it as JPG or PNG, or take a new photo. Nothing was saved."); } finally { setBusy(""); }
 }
 async function readPhoto() {
 if (!photo) return;
 setBusy("ai"); setMsg(null);
 const fd = new FormData();
 fd.append("photo", photo.blob, "khata.jpg");
 const res = await fetch("/api/import/khata", { headers: csrfHeaders(), method: "POST", body: fd }).catch(() => null);
 const data = await res?.json().catch(() => null) as { page?: KhataPage; error?: string } | null;
 setBusy("");
 if (!res?.ok || !data?.page) return setMsg(data?.error ?? "Could not reach the server. Check the connection and try again. Nothing was saved.");
 if (data.page.rows.length === 0) return setMsg("The AI found no bills on this photo. Try a sharper photo of the whole page, taken from straight above.");
 setSource({ kind: "photo", name: photo.file.name });
 setPage(data.page);
 }
 type Outcome = { row: number; shopName: string; number: string; amount: number | null; dueDate: string; outcome: string; reason: string; invoiceId?: number; cashReported?: number };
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
 setMsg(null); setKhata(null);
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
 if (data.rows.length > 0) setPhoto(null);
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

 const [pasted, setPasted] = useState("");
 function readPasted() {
 setMsg(null);
 try {
 assertImportFileSize(new Blob([pasted]).size);
 const aoa = parsePastedRows(pasted);
 assertAoaWithinLimits(aoa);
 if (loadSheet(aoa, "csv", "Pasted rows").length === 0) setMsg("No rows found. Paste shop name, invoice number, amount and due date, one bill on each line.");
 else setPasted("");
 } catch (e) { setMsg(e instanceof ImportGuardError ? e.message : "Those rows could not be read. Copy them again and paste."); }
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
 // The page shows one form at a time: bring this one forward.
 window.dispatchEvent(new Event("duemate:add-many"));
 if (/\.xlsx?$|\.csv$/i.test(file.name)) { setPhoto(null); setPage(null); setKhata(null); }
 if (/\.xlsx?$/i.test(file.name)) runXlsx(file);
 else if (/\.csv$/i.test(file.name) || file.type === "text/csv") runCsv(file);
 else if (ai) showPhoto(file);
 else runOcr(file);
 }

 // A file may be dropped anywhere on the page, so a near miss never makes
 // the browser leave the page to open the file.
 const [over, setOver] = useState(false);
 const drop = useRef(handleFile), busyNow = useRef(busy);
 drop.current = handleFile; busyNow.current = busy;
 useEffect(() => {
 const files = (e: DragEvent) => Boolean(e.dataTransfer?.types.includes("Files"));
 const move = (e: DragEvent) => { if (files(e)) { e.preventDefault(); setOver(true); window.dispatchEvent(new Event("duemate:add-many")); } };
 const leave = (e: DragEvent) => { if (!e.relatedTarget) setOver(false); };
 const put = (e: DragEvent) => {
 if (!files(e)) return;
 e.preventDefault(); setOver(false);
 const f = e.dataTransfer?.files[0];
 if (f && !busyNow.current) drop.current(f);
 };
 window.addEventListener("dragover", move); window.addEventListener("dragleave", leave); window.addEventListener("drop", put);
 return () => { window.removeEventListener("dragover", move); window.removeEventListener("dragleave", leave); window.removeEventListener("drop", put); };
 }, []);
 // One input for both: "Take a photo" opens the camera on a phone.
 function choose(camera: boolean) {
 const el = file.current;
 if (!el) return;
 if (camera) { el.accept = "image/*"; el.setAttribute("capture", "environment"); } else { el.accept = ACCEPT; el.removeAttribute("capture"); }
 el.click();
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

 function confirm() {
 if (rows) send(rows.map(({ shopName, number, amount, dueDate, phone, uncertain }) => ({ shopName, number, amount, dueDate, ...(phone ? { phone } : {}), uncertain })));
 }
 async function send(body: object[], fromKhata?: { rows: KhataSaveRow[]; left: KhataLeft }) {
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
 rows: body,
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
 setPage(null); setPhoto(null); setKhata(fromKhata ?? null);
 router.refresh();
 } else {
 setMsg(data.error ?? "Save failed — nothing was saved.");
 }
 }

 const reviewing = Boolean((rows && rows.length > 0) || photo);
 const notImported = result?.outcomes.filter((o) => o.outcome !== "created") ?? [];
 function discard() { setRows(null); setRaw(null); setMap(null); setResult(null); setMsg(null); setPhoto(null); setPage(null); setKhata(null); }

 const reading = busy === "photo" ? "Opening the photo…" : busy === "ai" ? "Reading the page…" : busy === "ocr" ? "Reading the photo…" : busy === "csv" ? "Reading CSV…" : busy === "xlsx" ? "Reading spreadsheet…" : null;
 return (
 <section aria-labelledby="import-h">
 <h2 id="import-h" className="text-[1.25rem] font-bold tracking-[-0.01em]">Import a list or khata photo</h2>
 <p className="mt-1 text-vault-muted">Photograph the khata or upload a CSV / spreadsheet. Nothing is saved until you confirm.</p>
 <div>
 <input ref={file} type="file" accept={ACCEPT} className="hidden" aria-label="File or photo to import"
 onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); e.target.value = ""; }} />
 {reviewing ? (
 <div className={`mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border-2 border-dashed px-4 py-2 ${over ? "border-vault-gold bg-accent-soft" : "border-hairline"}`}>
 <button type="button" onClick={() => choose(false)} disabled={busy !== ""} className={ghostBtn + " min-h-11"}>{reading ?? "Choose another file"}</button>
 <button type="button" onClick={discard} disabled={busy !== ""} className="min-h-11 text-sm font-semibold text-vault-muted hover:text-vault-ink">Discard</button>
 </div>
 ) : (
 <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
 <div aria-busy={reading !== null} className={`flex min-h-64 flex-col items-center justify-center rounded-2xl border-2 border-dashed px-5 py-8 text-center transition-colors ${over ? "border-vault-gold bg-accent-soft" : "border-[#c5d3cc] bg-[#fafcfb]"}`}>
 <Icon name="upload" className="h-9 w-9 text-vault-gold" />
 <p role="status" className="mt-3 text-[1.1rem] font-bold">{reading ?? (over ? "Drop it here" : <><span className="hidden sm:inline">Drop a file here</span><span className="sm:hidden">Add your list</span></>)}</p>
 <p className="mt-1 text-sm text-vault-muted">Photo, CSV or Excel, up to {Math.round(IMPORT_LIMITS.maxFileBytes / (1024 * 1024))} MB</p>
 <div className="mt-5 flex w-full flex-col justify-center gap-2 sm:w-auto sm:flex-row">
 <button type="button" onClick={() => choose(true)} disabled={busy !== ""} className={goldBtn + " min-h-11 sm:hidden"}>Take a photo</button>
 <button type="button" onClick={() => choose(false)} disabled={busy !== ""} className={goldBtn + " min-h-11 max-sm:border max-sm:border-hairline max-sm:bg-surface max-sm:text-vault-ink"}>Choose a file or photo</button>
 </div>
 <a href="/api/import/template" className="mt-3 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-vault-gold hover:text-vault-goldsoft" download><Icon name="download" className="h-[18px] w-[18px]" />Download the template</a>
 </div>
 <PhotoToRows />
 </div>
 )}
 {!reviewing && (
 <Disclosure summary="Or paste rows from Excel or Google Sheets" className="mt-4 max-w-2xl">
 <label className="block text-sm font-medium text-vault-ink">Shop, invoice number, amount, due date, mobile (optional)
 <textarea value={pasted} onChange={(e) => setPasted(e.target.value)} rows={5} spellCheck={false} placeholder={"Rahim Store\tINV-230\t6000\t2026-12-31"} className={inputCls + " mt-1 font-mono !text-sm"} /></label>
 <button type="button" onClick={readPasted} disabled={busy !== "" || !pasted.trim()} className={ghostBtn + " mt-2 min-h-11"}>Read these rows</button>
 </Disclosure>
 )}
 {photo && !page && (
 <div className="mt-5 grid gap-5 md:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
 <img src={photo.url} alt="The photo you chose" className="mx-auto max-h-[26rem] w-full rounded-xl border border-hairline bg-[#f3f7f5] object-contain" />
 <div className="min-w-0 self-center">
 <h3 className="text-[1.15rem] font-bold">Is the page sharp and upright?</h3>
 <p className="mt-1 max-w-xl text-vault-muted">The AI reads handwriting in Bangla or English: the dates, shops, baki, paid and balance, the total and the notes. You check it all before anything is saved.</p>
 <div className="mt-4 flex flex-wrap gap-2">
 <button type="button" onClick={readPhoto} disabled={busy !== ""} aria-busy={busy === "ai"} className={goldBtn + " min-h-11 max-sm:w-full"}>{busy === "ai" ? "Reading the page…" : "Read with AI"}</button>
 <button type="button" onClick={() => showPhoto(photo.file, photo.blob, 1)} disabled={busy !== ""} className={ghostBtn + " min-h-11 max-sm:flex-1"}>Turn the photo</button>
 </div>
 <p className="mt-4 max-w-xl text-sm text-vault-muted">To be read, the photo is sent to Groq in the United States. DueMate does not keep the photo. <a href="/privacy" className="font-semibold text-vault-gold hover:text-vault-goldsoft">Privacy</a></p>
 <button type="button" onClick={() => runOcr(new File([photo.blob], photo.file.name, { type: "image/jpeg" }))} disabled={busy !== ""} className="mt-1 min-h-11 text-left text-sm font-semibold text-vault-gold hover:text-vault-goldsoft">Read it on our own server instead (printed text only)</button>
 </div>
 </div>
 )}
 {photo && page && <KhataReview key={photo.url} page={page} photo={photo.url} shops={shops} today={today} busy={busy !== ""} onSave={(body, left) => send(body, { rows: body, left })} />}
 {!reviewing && !result && (
 <Disclosure summary="What the file needs" className="mt-4 max-w-2xl">
 <p><b className="font-semibold text-vault-ink">Files.</b> A photo, a CSV, or the first sheet of .xlsx/.xls. Up to 10,000 rows.</p>
 <p><b className="font-semibold text-vault-ink">Columns.</b> Shop / customer, invoice / bill / memo no, amount / total, due date, and the shop&rsquo;s mobile number if you have it. Matched by heading; you can change the match.</p>
 <p><b className="font-semibold text-vault-ink">Dates.</b> Write the due date (yyyy-mm-dd); dd/mm/yyyy is also read.</p>
 </Disclosure>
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
 {result && khata && <KhataNext outcomes={result.outcomes} rows={khata.rows} left={khata.left} />}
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

/** After a khata page is saved: what still needs a person. */
function KhataNext({ outcomes, rows, left }: { outcomes: { outcome: string; invoiceId?: number; cashReported?: number; shopName: string }[]; rows: KhataSaveRow[]; left: KhataLeft }) {
 const cash = outcomes.reduce((a, o) => a + (o.cashReported ?? 0), 0), noted = outcomes.map((o, i) => ({ ...o, note: rows[i]?.note })).filter((o) => o.invoiceId && o.note);
 const known = outcomes.flatMap((o, i) => (o.outcome === "already_exists" && rows[i]?.paid ? [{ shop: o.shopName, paid: rows[i].paid! }] : []));
 const link = "inline-flex min-h-11 items-center font-semibold text-vault-gold hover:text-vault-goldsoft";
 if (!cash && !known.length && !noted.length && !left.payments.length && !left.notes.length) return null;
 return (
 <section aria-label="What is left to do" className="mt-4">
 <h3 className="font-semibold">Next, from this page</h3>
 <ul className="mt-2 divide-y divide-hairline rounded-xl border border-hairline">
 {cash > 0 && <li className="flex flex-wrap items-center justify-between gap-x-4 px-4 py-1.5"><span className="py-1.5"><b className="font-semibold">{formatTaka(cash)} was written as paid.</b> The owner confirms it, then the bills go down.</span><a href="/dashboard/settlement" className={link}>Check the cash →</a></li>}
 {known.map((k, i) => <li key={`k${i}`} className="flex flex-wrap items-center justify-between gap-x-4 px-4 py-1.5"><span className="min-w-0 flex-1 basis-60 py-1.5"><b className="font-semibold">{formatTaka(k.paid)} from {k.shop} was not saved.</b> The bill was already here. Is this payment in Payments yet?</span><a href="/dashboard/settlement" className={link}>Look in Payments →</a></li>)}
 {left.payments.map((p, i) => <li key={i} className="flex flex-wrap items-center justify-between gap-x-4 px-4 py-1.5"><span className="py-1.5"><b className="font-semibold">{formatTaka(p.amount)} from {p.shop || "a shop"}</b>{isISODate(p.date) ? `, ${formatDateBD(p.date)}` : ""}: not saved yet.</span><a href="/dashboard/settlement" className={link}>Write it down in Payments →</a></li>)}
 {noted.map((o) => <li key={o.invoiceId} className="flex flex-wrap items-center justify-between gap-x-4 px-4 py-1.5"><span className="min-w-0 py-1.5 [overflow-wrap:anywhere]"><b className="font-semibold">{o.shopName}:</b> {o.note}</span><a href={`/dashboard/follow-up/${o.invoiceId}`} className={link}>Follow up →</a></li>)}
 {left.notes.map((n, i) => <li key={`n${i}`} className="px-4 py-3 [overflow-wrap:anywhere]"><span className="text-vault-muted">Not kept, no bill was chosen:</span> {n}</li>)}
 </ul>
 </section>
 );
}

/** What happens to a photo: written lines become rows, and the one that is
 *  hard to read waits for a person. Drawn, with no made-up shops or amounts. */
function PhotoToRows() {
 const ink = "M0 0c4-7 8 5 12-1s6-5 9 1 7 4 10-2 8-3 11 2";
 return (
 <figure className="flex flex-col justify-center rounded-2xl bg-[#f3f7f5] p-5 sm:p-6">
 <svg viewBox="0 0 340 176" role="img" aria-label="A page of the khata becomes rows on the screen. One row that is hard to read is marked for you to check." className="w-full">
 <g transform="rotate(-3 60 88)">
 <rect x="6" y="12" width="118" height="152" rx="5" fill="#fff" stroke="#d5dfda" />
 <path d="M26 12v152" stroke="#eab8b0" />
 {[0, 1, 2, 3].map((k) => <g key={k} transform={`translate(0 ${46 + k * 31})`}><path d="M6 9h118" stroke="#dbe5f1" /><path d={ink} transform="translate(33 2)" fill="none" stroke={k === 2 ? "#a9b4ae" : "#33507e"} strokeWidth="2" strokeLinecap="round" strokeDasharray={k === 2 ? "5 5" : undefined} /><path d={ink} transform="translate(90 2) scale(.62 .8)" fill="none" stroke={k === 2 ? "#a9b4ae" : "#33507e"} strokeWidth="2.2" strokeLinecap="round" /></g>)}
 </g>
 <path d="M139 88h22m-7-7 7 7-7 7" fill="none" stroke="#0b7a54" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
 <rect x="176" y="12" width="158" height="152" rx="8" fill="#fff" stroke="#d5dfda" />
 <g fontSize="10.5" fontWeight="600" fill="#585d55"><text x="188" y="32">Shop</text><text x="248" y="32">Due</text><text x="322" y="32" textAnchor="end">Amount</text></g>
 {[0, 1, 2, 3].map((k) => <g key={k} transform={`translate(0 ${42 + k * 30})`}>{k === 2 && <rect x="177" y="0" width="156" height="30" fill="#fbf1d3" />}<path d="M177 0h156" stroke="#e3eae6" />
 {k === 2 ? <text x="188" y="19" fontSize="11.5" fontWeight="700" fill="#6b4a00">You check this one</text> : <><rect x="188" y="11" width={[40, 34, 0, 44][k]} height="8" rx="4" fill="#9fb0a8" /><rect x="248" y="11" width="24" height="8" rx="4" fill="#cdd8d2" /><rect x={322 - [36, 28, 0, 32][k]} y="11" width={[36, 28, 0, 32][k]} height="8" rx="4" fill="#7b8a83" /></>}</g>)}
 </svg>
 <figcaption className="mt-3 text-center text-sm text-vault-muted">The page becomes rows. You check them, then save.</figcaption>
 </figure>
 );
}
