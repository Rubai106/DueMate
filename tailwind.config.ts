import type { Config } from "tailwindcss";

export default {
  content: ["./app/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        navy: { 950: "#060d1f", 900: "#0a1430", 800: "#101d42" },
        gold: { DEFAULT: "#d9a441", soft: "#e8bc62" },
      },
      fontFamily: {
        display: ["Fraunces", "Noto Sans Bengali", "serif"],
        body: ["Inter", "sans-serif"],
        mono: ["'Space Mono'", "monospace"],
      },
    },
  },
  plugins: [],
} satisfies Config;
