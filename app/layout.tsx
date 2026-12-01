import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "DueMate — Trade Credit Resolution",
  description: "From unpaid invoices to matched, confirmed payments — with trust on both sides.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,600..900;1,9..144,600..900&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;700&family=Space+Mono:wght@400;700&family=Noto+Sans+Bengali:wght@500;700&family=Spectral:ital,wght@0,500;0,600;0,700;1,500;1,600&family=Archivo:wght@400;500;600;700&family=Noto+Serif+Bengali:wght@500;600&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="bg-navy-950 text-[#e9eef7] font-body antialiased">{children}</body>
    </html>
  );
}
