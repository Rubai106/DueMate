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
        display: ["Fraunces", "Noto Sans Bengali", "serif"],
        body: ["Inter", "sans-serif"],
        mono: ["'Space Mono'", "monospace"],
        // Design 1 type (v0.11.8): Spectral headings/totals, Archivo
        // body, Space Mono labels — with Bengali fallbacks.
        vault: ["Spectral", "'Noto Serif Bengali'", "Georgia", "serif"],
        vaultbody: ["Archivo", "'Noto Sans Bengali'", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [],
} satisfies Config;
