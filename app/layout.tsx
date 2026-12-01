import type { Metadata } from "next";
import { Hind_Siliguri, Manrope } from "next/font/google";
import "./globals.css";

// v0.11.15: Manrope (English) + Hind Siliguri (Bangla) via
// next/font/google — fetched once at build time and bundled into the
// deployed app, so the repo carries no binary font files and visitors
// need no runtime Google fetch. Manrope is variable (200–800); Hind
// Siliguri is 400/500/600/700 in Bengali + latin subsets, so Bangla
// glyphs (incl. the ৳ taka sign U+09F3) fall through to it. The
// --font-manrope / --font-hind-siliguri variables are what the
// Tailwind tokens (and the canvas coin) read.
const manrope = Manrope({
  subsets: ["latin"],
  weight: "variable",
  variable: "--font-manrope",
  display: "swap",
});

const hindSiliguri = Hind_Siliguri({
  subsets: ["bengali", "latin"],
  weight: ["400", "500", "600", "700"],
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
