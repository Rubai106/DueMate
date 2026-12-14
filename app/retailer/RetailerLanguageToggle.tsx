"use client";
import { useRouter } from "next/navigation";
import { RETAILER_LANG_COOKIE, type RetailerLang } from "@/lib/retailer-i18n";

// Bangla / English toggle for the retailer page (v0.15.1, Batch 4,
// audit J-P1-13). The choice lives in a cookie scoped to /retailer
// so the staff dashboard is never affected, and the server page
// reads it on every load — no client state to hydrate wrong. The
// default is Bangla (the server treats a missing or unknown cookie
// as Bangla), so a retailer who never touches this still reads
// Bangla. Switching refreshes the server render in place.
export default function RetailerLanguageToggle({
  lang,
  label,
}: {
  lang: RetailerLang;
  label: string;
}) {
  const router = useRouter();

  function setLang(next: RetailerLang) {
    if (next === lang) return;
    document.cookie = `${RETAILER_LANG_COOKIE}=${next}; path=/retailer; max-age=${60 * 60 * 24 * 365}; SameSite=Lax`;
    router.refresh();
  }

  const btn = (value: RetailerLang, text: string) => (
    <button
      key={value}
      type="button"
      onClick={() => setLang(value)}
      aria-pressed={lang === value}
      className={`rounded-full px-3 py-1 text-xs font-bold transition-colors ${
        lang === value
          ? "bg-vault-gold text-white"
          : "text-vault-muted hover:text-vault-ink"
      }`}
    >
      {text}
    </button>
  );

  return (
    <div className="flex items-center justify-center gap-2">
      <span className="text-xs text-vault-muted">{label}:</span>
      <span className="inline-flex items-center gap-1 rounded-full border border-hairline p-1">
        {btn("bn", "বাংলা")}
        {btn("en", "English")}
      </span>
    </div>
  );
}
