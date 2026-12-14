import type { Config } from "tailwindcss";

export default {
  content: ["./app/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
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
        paper: "#f7f4ec",
        surface: "#fffdf8",
        ink: "#1c1a15",
        muted: "#5c665e",
        hairline: "#e3ddcf",
        accent: {
          DEFAULT: "#17603c",
          soft: "#dcebe0",
          panel: "#1a4630",
          deep: "#123524",
        },
        navy: { 950: "#f7f4ec", 900: "#fffdf8", 800: "#dcebe0" },
        gold: { DEFAULT: "#17603c", soft: "#1a4630" },
        vault: {
          navy: "#f7f4ec",
          navy2: "#fffdf8",
          navy3: "#ffffff",
          side: "#123524",
          panel: "#fffdf8",
          gold: "#17603c",
          gold2: "#123524",
          goldsoft: "#2e7d52",
          ink: "#1c1a15",
          muted: "#5c665e",
          muted2: "#667065",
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
