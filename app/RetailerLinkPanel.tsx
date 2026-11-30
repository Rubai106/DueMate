"use client";
import { useState } from "react";

// Staff-only panel (v0.11.0, Phase 1 item 1b): generate a signed
// one-time retailer link per shop. The link works once, lasts 24
// hours, and opens that shop's bills — the retailer taps once on the
// confirmation page to open them (v0.11.2, review item 2c: merely
// opening the link, e.g. a preview, does not use it up). Share it
// with the retailer over whatever channel you already use. No phone
// number is involved.
export default function RetailerLinkPanel({ shops }: { shops: { id: number; name: string }[] }) {
  const [shopId, setShopId] = useState(shops[0]?.id ?? 0);
  const [link, setLink] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [secretConfigured, setSecretConfigured] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  async function generate() {
    if (!shopId) return;
    setBusy(true);
    setMsg(null);
    setLink(null);
    const res = await fetch("/api/retailer/links", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ shopId }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMsg(`✕ ${data.error ?? "Could not make a link."}`);
      return;
    }
    setLink(data.link as string);
    setExpiresAt(data.expiresAt as string);
    setSecretConfigured(data.secretConfigured !== false);
    setCopied(false);
  }

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setMsg("Copy the link from the box below.");
    }
  }

  if (shops.length === 0) {
    return <p className="mt-3 text-sm text-white/50">Add a shop first — links are made per shop.</p>;
  }

  return (
    <div>
      <h3 className="mt-6 font-mono text-[11px] uppercase tracking-[0.25em] text-gold">Send a shop its bills link</h3>
      <p className="mt-2 text-sm leading-relaxed text-white/60">
        One link per shop — the retailer taps once to open their bills, and the link lasts 24
        hours. Send it to the retailer; their phone number alone never opens
        their bills.
      </p>
      <select
        className="mt-4 w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-white focus:border-gold focus:outline-none"
        value={shopId}
        onChange={(e) => { setShopId(Number(e.target.value)); setLink(null); setMsg(null); }}
      >
        {shops.map((s) => (
          <option key={s.id} value={s.id} className="text-black">{s.name}</option>
        ))}
      </select>
      <button
        onClick={generate}
        disabled={busy || !shopId}
        className="mt-3 w-full rounded-lg bg-gold px-5 py-2.5 text-sm font-bold text-[#231600] transition-colors hover:bg-gold-soft disabled:opacity-50"
      >
        {busy ? "Making a link…" : "Make a one-time link"}
      </button>
      {link && (
        <div className="mt-4">
          <p className="break-all rounded-lg border border-white/15 bg-white/5 px-3 py-2 font-mono text-xs text-white/80">{link}</p>
          <button
            onClick={copy}
            className="mt-2 w-full rounded-lg border border-white/20 px-4 py-2 text-sm font-semibold text-white/80 transition-colors hover:border-gold hover:text-white"
          >
            {copied ? "✓ Copied — send it to the retailer" : "Copy link"}
          </button>
          <p className="mt-2 text-xs text-white/40">
            Single-use, expires {expiresAt ? new Date(expiresAt).toLocaleString() : "in 24 hours"}.
            {!secretConfigured && " Warning: RETAILER_LINK_SECRET is not set — this link dies when the server restarts."}
          </p>
        </div>
      )}
      {msg && <p className="mt-3 text-sm leading-relaxed text-white/75">{msg}</p>}
    </div>
  );
}
