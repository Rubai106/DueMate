"use client";
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { toWaMeNumber, whatsappUrl } from "../lib/phones.ts";
import { copyText } from "../lib/clipboard.ts";
// v0.16.0, P2 batch, audit J-P2-03: the shop picker uses the
// shared atoms now (focus ring included).
import { inputCls } from "@/lib/ui";
import { csrfHeaders } from "@/lib/csrf-client";

// Staff-only panel (v0.11.0, Phase 1 item 1b): generate a signed
// one-time retailer link per shop. The link works once, lasts 24
// hours, and opens that shop's bills — the retailer taps once on the
// confirmation page to open them (v0.11.2, review item 2c: merely
// opening the link, e.g. a preview, does not use it up). No phone
// number is involved in opening the link itself — the phone is only
// used to address the WhatsApp send option (v0.11.5).
//
// Send options (v0.11.5, direct-send): ONE tap on "Make a one-time
// link and send on WhatsApp" creates the link AND opens WhatsApp
// with the shop's phone and a short Bangla message carrying the link
// verbatim (same lib/phones.ts whatsappUrl() helper, same message
// wording as before). "Copy link" copies the link value to the
// clipboard (making one first if there is none yet). Once made, the
// link value IS shown as a tappable URL (staff asked to see/check
// what they are sending) and the QR of the SAME link is clickable
// too — both open the one-time link, so the panel warns that opening
// it here replaces any retailer view in this browser. The WhatsApp
// URL itself is never rendered as text (it lives only in the
// window.open handler).
export default function RetailerLinkPanel({ shops }: { shops: { id: number; name: string; phone?: string }[] }) {
 const [shopId, setShopId] = useState(shops[0]?.id ?? 0);
 const [link, setLink] = useState<string | null>(null);
 const [expiresAt, setExpiresAt] = useState<string | null>(null);
 const [secretConfigured, setSecretConfigured] = useState(true);
 const [msg, setMsg] = useState<string | null>(null);
 const [busy, setBusy] = useState(false);
 const [copied, setCopied] = useState(false);
 const [copyFailed, setCopyFailed] = useState(false);
 const [qr, setQr] = useState<string | null>(null);
 const [mintedFor, setMintedFor] = useState<string | null>(null);

 // Dropdown refresh: after a router.refresh() the shops prop can
 // change under the panel — never point at a shop no longer listed.
 const selShopId = shops.some((s) => s.id === shopId) ? shopId : (shops[0]?.id ?? 0);
 const shop = shops.find((s) => s.id === selShopId);
 // WhatsApp only works when the shop has a usable BD mobile number;
 // without one the one-tap button stays disabled (see below).
 const waUsable = toWaMeNumber(shop?.phone) !== null;

 // Short friendly Bangla message, link inside verbatim.
 function waText(shopName: string, linkValue: string): string {
 return `আসসালামু আলাইকুম ${shopName}, আপনার DueMate বিলের লিংক: ${linkValue} — একবার ব্যবহার করা যাবে, ২৪ ঘণ্টা বৈধ।`;
 }

 // QR of the same link, generated client-side once the link exists
 // (the link is made by a client fetch, so no server round-trip).
 // Same `qrcode` dep and margin as the receipt QR in page.tsx.
 useEffect(() => {
 let cancelled = false;
 setQr(null);
 if (!link) return;
 QRCode.toDataURL(link, { margin: 1, width: 192 })
 .then((url) => { if (!cancelled) setQr(url); })
 .catch(() => { if (!cancelled) setQr(null); });
 return () => { cancelled = true; };
 }, [link]);

 // Create one link via the API. Returns the link, or null on failure
 // (with the error in `msg`). Shared by both send options.
 async function makeLink(): Promise<string | null> {
 if (!selShopId) return null;
 setBusy(true);
 setMsg(null);
 setLink(null);
 setCopied(false);
 try {
 const res = await fetch("/api/retailer/links", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({ shopId: selShopId }),
 });
 const data = await res.json().catch(() => ({}));
 if (!res.ok) {
 setMsg(`✕ ${data.error ?? "Could not make a link."}`);
 return null;
 }
 if (data.shopId !== selShopId) { setMsg("✕ The link came back for a different shop - it was not used. Try again."); return null; }
 const made = data.link as string;
 setLink(made);
 setMintedFor(data.shopName ?? shop?.name ?? null);
 setExpiresAt(data.expiresAt as string);
 setSecretConfigured(data.secretConfigured !== false);
 return made;
 } catch {
 setMsg("✕ Could not make a link — check your connection and try again.");
 return null;
 } finally {
 setBusy(false);
 }
 }

 // One tap: make the link, then immediately open WhatsApp with it.
 // The tab is opened synchronously inside the tap gesture so the
 // open can never be blocked as a popup while the link is being made
 // (the fetch is async and may outlive the tap's activation, e.g. on
 // a slow connection); it is navigated to WhatsApp once the link
 // exists, and closed again if making the link fails. No features
 // argument on window.open: in this Chromium a features string makes
 // the call return null even on a real tap, so the opener link is cut
 // with win.opener = null instead (the programmatic equivalent of
 // the usual no-opener flag). The WhatsApp URL is never rendered as
 // text — it only lives in this handler. If the browser blocks the
 // open anyway, say so plainly instead of claiming success.
 async function makeAndSend() {
 if (busy || !selShopId || !waUsable || !shop) return;
 const win = window.open("about:blank", "_blank");
 if (win) {
 try { win.opener = null; } catch { /* keep going — navigation still works */ }
 }
 const made = await makeLink();
 if (!made) {
 win?.close();
 return;
 }
 const href = whatsappUrl(shop.phone, waText(shop.name, made));
 if (!href) {
 win?.close();
 setMsg("Add the shop's phone number to send on WhatsApp.");
 return;
 }
 if (win) {
 win.location.href = href;
 setMsg(`Link made — WhatsApp opened for ${shop.name}.`);
 return;
 }
 const fallback = window.open(href, "_blank");
 if (fallback) {
 try { fallback.opener = null; } catch { /* keep going */ }
 setMsg(`Link made — WhatsApp opened for ${shop.name}.`);
 } else {
 setMsg("Link made — but WhatsApp didn't open (popup blocked). Tap Copy link and send it to the retailer.");
 }
 }

 // Copy the link value to the clipboard. With no link yet, make one
 // first, then copy it.
 // (v0.11.16, copy-button fix: the copy itself goes through the
 // shared lib/clipboard.ts helper — Clipboard API with a hidden-
 // textarea execCommand fallback, and the real error surfaced in
 // `msg` instead of a generic "try again". The mint still happens on
 // demand inside copy(): pre-minting on shop select was considered
 // and rejected — it would mint a single-use link on every dropdown
 // change, most of them never sent, orphaning a row per select. The
 // fallback is the fix for a write landing outside the gesture.)
 async function copy() {
 if (busy) return;
 let value = link;
 if (!value) {
 value = await makeLink();
 if (!value) return;
 }
 // v0.26.0: say exactly what happened. Success names the shop and
 // shows the copied link; failure never claims success and leaves the
 // link selected in a box so it can be copied by hand.
 try {
 await copyText(value);
 setCopied(true);
 setCopyFailed(false);
 setMsg(null);
 } catch (err) {
 setCopied(false);
 setCopyFailed(true);
 const reason = err instanceof Error ? err.message : "";
 setMsg(`Could not copy automatically${reason ? ` (${reason})` : ""}. Select the link in the box below and copy it by hand.`);
 }
 }

 if (shops.length === 0) {
 return <p className="mt-3 text-sm text-vault-muted">Add a shop first — links are made per shop.</p>;
 }

 return (
 <div>
 {shops.length > 1 && <p className="mt-3 text-sm text-vault-muted">One private link per shop. Lasts 24 hours.</p>}
 {shops.length > 1 && <select
 className={inputCls + " mt-4"}
 value={selShopId}
 onChange={(e) => { setShopId(Number(e.target.value)); setLink(null); setMintedFor(null); setMsg(null); setCopied(false); setCopyFailed(false); }}
 >
 {shops.map((s) => (
 <option key={s.id} value={s.id} className="text-black">{s.name}{s.phone ? ` (${s.phone})` : ""}</option>
 ))}
 </select>}
 <button
 onClick={makeAndSend}
 disabled={busy || !selShopId || !waUsable}
 className="mt-3 w-full rounded-lg bg-[#25D366] px-5 py-2.5 text-sm font-bold text-[#062b16] transition-colors hover:bg-[#1eb856] disabled:cursor-not-allowed disabled:bg-black/[0.06] disabled:text-vault-muted/60"
 >
 {busy ? "Making link…" : "Make a one-time link and send on WhatsApp"}
 </button>
 {!waUsable && (
 <p className="mt-1 text-xs text-vault-muted">Add the shop&apos;s phone number to send on WhatsApp.</p>
 )}
 <button
 onClick={copy}
 disabled={busy || !selShopId}
 className="mt-2 w-full rounded-lg border border-hairline px-4 py-2 text-sm font-semibold text-vault-ink/80 transition-colors hover:border-vault-gold hover:text-vault-ink disabled:cursor-not-allowed disabled:border-hairline disabled:text-vault-muted/60"
 >
 {copied && link ? "✓ Copied" : "Copy link"}
 </button>
 {link && (copied || copyFailed) && (
 <div role="status" className={`mt-2 rounded-lg border px-3 py-2 text-sm ${copied ? "border-[#bcdcc4] bg-[#eef7f0] text-[#1d5b2c]" : "border-[#ecd894] bg-[#fdf6e2] text-[#5c4200]"}`}>
 <p className="font-semibold">{copied ? `Copied the bill link for ${mintedFor ?? shop?.name}.` : "Not copied — copy it by hand:"}</p>
 <input readOnly aria-label="Bill link" value={link} onFocus={(e) => e.currentTarget.select()} className={inputCls + " mt-1 font-mono text-xs"} />
 <p className="mt-1 text-xs">One use · valid until {expiresAt ? new Date(expiresAt).toLocaleString("en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "24 hours from now"}.</p>
 </div>
 )}
 {link && (
 <div className="mt-4">
 <p role="status" className="text-sm font-semibold text-accent">Link made for {mintedFor ?? shop?.name} — send it to that shop only. Opening it in this browser replaces any retailer view already open here.</p>
 <a href={link} target="_blank" rel="noreferrer" className="mt-2 block break-all rounded-lg border border-hairline bg-paper px-3 py-2 font-mono text-xs font-semibold text-accent">{link}</a>
 {qr && (
 <div className="mt-4 text-center">
 <a href={link} target="_blank" rel="noreferrer" aria-label="Open the retailer link (same as scanning the QR code)" className="inline-block rounded-lg focus:outline-none focus:ring-2 focus:ring-vault-gold">
 <img
 src={qr}
 alt="QR code — the retailer scans this at the shop to open their bills link"
 width={192}
 height={192}
 className="mx-auto rounded-lg border border-hairline bg-white p-2"
 />
 </a>
 <p className="mt-2 text-xs text-vault-muted">
 Or scan this QR at the shop — it opens the same one-time link. Tapping the QR opens it here.
 </p>
 </div>
 )}
 <p className="mt-2 text-xs text-vault-muted">
 Single-use, expires {expiresAt ? new Date(expiresAt).toLocaleString() : "in 24 hours"}.
 {!secretConfigured && " Warning: RETAILER_LINK_SECRET is not set — this link dies when the server restarts."}
 </p>
 </div>
 )}
 {msg && <p className="mt-3 text-sm leading-relaxed text-vault-ink/75">{msg}</p>}
 </div>
 );
}
