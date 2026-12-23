// ESLint (v0.24.0). Catches real defects — unused code, unreachable code,
// accidental globals, unsafe patterns — without restyling the codebase.
// Formatting is not linted. `npm run lint` fails only on errors.
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";

export default tseslint.config(
  { ignores: [".next/**", "node_modules/**", "vendor/**", "public/**", "next-env.d.ts", "gateway/**", "labs/**/.runtime/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { process: "readonly", console: "readonly", Buffer: "readonly", URL: "readonly", fetch: "readonly", crypto: "readonly",
        setTimeout: "readonly", clearTimeout: "readonly", setInterval: "readonly", clearInterval: "readonly", window: "readonly",
        document: "readonly", navigator: "readonly", location: "readonly", FormData: "readonly", Blob: "readonly", File: "readonly",
        Request: "readonly", Response: "readonly", Headers: "readonly", AbortController: "readonly", TextEncoder: "readonly",
        TextDecoder: "readonly", structuredClone: "readonly", performance: "readonly", globalThis: "readonly", __dirname: "readonly",
        require: "readonly", module: "writable", exports: "writable", HTMLElement: "readonly", HTMLInputElement: "readonly",
        HTMLFormElement: "readonly", HTMLCanvasElement: "readonly", localStorage: "readonly", sessionStorage: "readonly",
        requestAnimationFrame: "readonly", cancelAnimationFrame: "readonly", Event: "readonly", URLSearchParams: "readonly",
        queueMicrotask: "readonly", MediaRecorder: "readonly", Audio: "readonly", atob: "readonly", btoa: "readonly" },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }],
      "@typescript-eslint/no-require-imports": "off",
      "@typescript-eslint/no-empty-object-type": "off",
      "no-empty": ["error", { allowEmptyCatch: true }],
      "prefer-const": "warn",
      "no-useless-escape": "warn",
      "no-control-regex": "off",
      "no-irregular-whitespace": "off",
    },
  },
  { files: ["**/*.tsx"], plugins: { "react-hooks": reactHooks }, rules: { "react-hooks/rules-of-hooks": "error", "react-hooks/exhaustive-deps": "warn" } },
  { files: ["migrations/**/*.js"], rules: { "@typescript-eslint/no-unused-vars": "off" } },
  // Browser-automation scripts run code inside the page (page.evaluate).
  { files: ["scripts/**/*.mjs"], languageOptions: { globals: { getComputedStyle: "readonly", innerWidth: "readonly", innerHeight: "readonly", scrollY: "readonly" } } },
);
