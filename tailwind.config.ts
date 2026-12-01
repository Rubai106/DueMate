import type { Config } from "tailwindcss";

export default {
  content: ["./app/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        navy: { 950: "#060d1f", 900: "#0a1430", 800: "#101d42" },
        gold: { DEFAULT: "#d9a441", soft: "#e8bc62" },
        // Design 1 "Vault Sidebar" (v0.11.8 dashboard rebuild) — Coin
        // Vault tokens from the picked gold design. Additive on purpose:
        // the existing navy/gold tokens stay untouched so the retailer
        // and login pages keep their current look.
        vault: {
          navy: "#060b1f",
          navy2: "#0a1330",
          navy3: "#0d1738",
          side: "#070e28",
          panel: "#091028",
          gold: "#e9b949",
          gold2: "#c9962a",
          goldsoft: "#f5d67b",
          ink: "#f2ecdc",
          muted: "#a9b2cc",
          muted2: "#7f8aa8",
        },
      },
      fontFamily: {
        // v0.11.15: ONE sans throughout — Manrope (English) + Hind
        // Siliguri (Bangla), Option 3 from the font choices, via
        // next/font/google (variables set in app/layout.tsx). The
        // Spectral serif headlines and the Fraunces display face are
        // gone everywhere; the mono eyebrow labels are Manrope
        // semibold uppercase with the tracking the classes already
        // apply, so the label texture stays without a third Latin
        // face in play. Bangla glyphs fall through to Hind Siliguri
        // (Manrope has none). All five tokens resolve to the same
        // stack on purpose — the class names stay put, only the
        // faces change.
        display: ["var(--font-manrope)", "var(--font-hind-siliguri)", "sans-serif"],
        body: ["var(--font-manrope)", "var(--font-hind-siliguri)", "sans-serif"],
        mono: ["var(--font-manrope)", "var(--font-hind-siliguri)", "sans-serif"],
        vault: ["var(--font-manrope)", "var(--font-hind-siliguri)", "sans-serif"],
        vaultbody: ["var(--font-manrope)", "var(--font-hind-siliguri)", "sans-serif"],
      },
    },
  },
  plugins: [],
} satisfies Config;
