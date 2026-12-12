import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

// v0.21.1: Manrope (English) + Hind Siliguri (Bangla), self-hosted with
// next/font/local. v0.11.15 used next/font/google, which downloads the
// fonts at BUILD time — a build without access to fonts.googleapis.com
// (an offline judge machine, a locked-down CI, this release's sandbox)
// failed outright. The woff2 files in app/fonts come from the
// @fontsource npm packages (SIL Open Font License 1.1, licence files
// alongside); nothing is fetched at build or run time. Manrope is the
// variable latin file (200–800). Hind Siliguri carries only the Bengali
// subset: latin text is set in Manrope first, so Bangla glyphs (incl.
// the ৳ taka sign U+09F3) fall through to it exactly as before.
const manrope = localFont({
  src: [{ path: "./fonts/manrope-latin-wght-normal.woff2", weight: "200 800", style: "normal" }],
  variable: "--font-manrope",
  display: "swap",
});

const hindSiliguri = localFont({
  src: [
    { path: "./fonts/hind-siliguri-bengali-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/hind-siliguri-bengali-500-normal.woff2", weight: "500", style: "normal" },
    { path: "./fonts/hind-siliguri-bengali-600-normal.woff2", weight: "600", style: "normal" },
    { path: "./fonts/hind-siliguri-bengali-700-normal.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-hind-siliguri",
  display: "swap",
});

export const metadata: Metadata = {
  title: "DueMate — Trade Credit Resolution",
  description: "From unpaid invoices to matched, confirmed payments — with trust on both sides.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${manrope.variable} ${hindSiliguri.variable}`}>
      <body className="bg-navy-950 text-[#e9eef7] font-body antialiased">{children}</body>
    </html>
  );
}
