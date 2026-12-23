import type { Config } from "tailwindcss";

export default {
  content: ["./app/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      // Small text was 12px: hard to read on a cheap phone in daylight.
      fontSize: { xs: ["0.8125rem", { lineHeight: "1.15rem" }] },
      colors: {
        // v0.27.0 — light neutral palette: soft grey-green page, white
        // cards, dark ink, one restrained teal-green accent (contrast is
        // measured in tests/focus-rings-targets-0160). Before that:
        // Green + warm paper palette (design apply, Dec 2026). The
        // legacy token NAMES stay (navy/gold/vault) so every existing
        // class keeps working; only the values change, mapped by the
        // role each token actually plays:
        //   page background -> paper, card/panel -> surface,
        //   primary text -> ink, secondary text -> muted,
        //   accent buttons/links -> deep green, sidebar -> darkest green.
        // vault-goldsoft is mostly TEXT (hover links, figures) and the
        // hover background of accent buttons, so it maps to a mid
        // green readable as text on paper (4.6:1) — NOT the pale
        // accent-soft tint, which would vanish as text. Use
        // accent-soft explicitly for soft tinted backgrounds.
        paper: "#f4f6f5",
        surface: "#ffffff",
        ink: "#14201a",
        muted: "#56625b",
        hairline: "#e1e7e3",
        accent: {
          DEFAULT: "#136a4f",
          soft: "#e0f0e8",
          panel: "#165a44",
          deep: "#0d3b2d",
        },
        navy: { 950: "#f4f6f5", 900: "#ffffff", 800: "#e0f0e8" },
        gold: { DEFAULT: "#136a4f", soft: "#165a44" },
        vault: {
          navy: "#f4f6f5",
          navy2: "#ffffff",
          navy3: "#ffffff",
          side: "#0d3b2d",
          panel: "#ffffff",
          gold: "#136a4f",
          gold2: "#0d3b2d",
          goldsoft: "#1a7a5b",
          ink: "#14201a",
          muted: "#56625b",
          muted2: "#5e6a63",
        },
      },
      boxShadow: {
        // One soft elevation for cards and tiles (v0.27.0): borders still
        // separate surfaces; the shadow only lifts them off the page.
        card: "0 1px 2px rgba(16, 32, 26, 0.04), 0 1px 3px rgba(16, 32, 26, 0.04)",
        // Floating layers only (the date picker): lifted clear of the page.
        pop: "0 12px 32px rgba(16, 32, 26, 0.16), 0 2px 6px rgba(16, 32, 26, 0.08)",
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
