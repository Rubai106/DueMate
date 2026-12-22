// v0.16.0, P2 batch, audit J-P2-02 — unify the three visual styles
// into the Vault: retailer/login/admin pages use the Vault tokens and
// the flat card, the landing gradients go flat (the coin stays the one
// glow), and one shared inputCls/goldBtn/ghostBtn/cardCls module
// (lib/ui.ts) replaces the copy-pasted definitions.
//
// Acceptance criteria (J-P2-02): one token set across
// landing/dashboard/retailer/login/admin; no `backdrop-blur-md` or
// old gold tokens in those pages.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { inputCls, goldBtn, ghostBtn, cardCls } from "../lib/ui.ts";

// v0.11.13: normalise CRLF — a Windows checkout has \r\n line endings,
// so a literal \n in a pin regex never matches. Every source read in
// this file goes through here.
const readSrc = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const app = (p: string) => readSrc(path.join(process.cwd(), "app", p));
const lib = (p: string) => readSrc(path.join(process.cwd(), "lib", p));

// The pages J-P2-02 unifies. The dashboard is already Vault; the
// receipt verifier is a public page in the same old-token language,
// so it is unified too.
const UNIFIED_PAGES = [
  "page.tsx",
  "login/page.tsx",
  "retailer/page.tsx",
  "retailer/RetailerActions.tsx",
  "retailer/PasteLinkForm.tsx",
  "retailer/RetailerLanguageToggle.tsx",
  "admin/page.tsx",
  "admin/AdminPanel.tsx",
  "receipts/verify/page.tsx",
];

// Old tokens: the navy/gold language the dashboard left behind.
const OLD_TOKENS = [
  /backdrop-blur/,
  /bg-gold(?!soft)/,
  /text-gold(?!soft)/,
  /bg-gold-soft/,
  /text-gold-soft/,
  /bg-navy-900/,
  /rounded-3xl/,
  /#d9a441/,
  /217, ?164, ?65/,
  /focus:border-gold/,
  /hover:border-gold/,
  /hover:bg-gold-soft/,
];

test("J-P2-02: the shared atoms module carries the Vault values", () => {
  assert.match(inputCls, /bg-vault-navy3/, "input uses the Vault panel navy");
  assert.match(inputCls, /text-vault-ink/, "input text is Vault ink");
  assert.match(inputCls, /focus:border-vault-gold/, "input focus is Vault gold");
  assert.match(goldBtn, /bg-vault-gold/, "gold button is Vault gold");
  assert.match(goldBtn, /hover:bg-vault-goldsoft/, "gold button hover is Vault gold-soft");
  assert.match(goldBtn, /disabled:bg-black\/\[0\.06\] disabled:text-vault-muted\/60/, "disabled button is grey on paper");
  assert.match(ghostBtn, /hover:border-vault-gold/, "ghost button hover is Vault gold");
  // v0.27.0: one card shape everywhere — the kit's 12px radius and one soft
  // elevation token (shadow-card); still no blur and no glow shadow.
  assert.match(cardCls, /rounded-xl/, "the card is 12px radius, the same as the dashboard kit's Card");
  assert.match(cardCls, /bg-vault-panel/, "the Vault card is the panel colour");
  assert.doesNotMatch(cardCls, /backdrop-blur/, "the Vault card has no blur");
  assert.doesNotMatch(cardCls, /shadow-(?!card\b)/, "the card carries only the shared soft elevation, no other shadow");
});

test("J-P2-02: no old tokens survive on the unified pages", () => {
  for (const p of UNIFIED_PAGES) {
    const src = app(p);
    for (const tok of OLD_TOKENS) {
      assert.doesNotMatch(src, tok, `${p} still carries an old token (${tok})`);
    }
  }
});

test("J-P2-02: the unified pages import the shared atoms", () => {
  // Every page that used to define its own atoms now imports them.
  // (dashboard/ui.tsx re-exports cardCls from the same module.)
  const importers: Record<string, string[]> = {
    // v0.28.0: sign-in and the admin panels no longer draw their own card —
    // AuthShell and the kit's Card do — so they have no cardCls to import.
    "login/page.tsx": ["inputCls", "goldBtn", "ghostBtn"],
    "login/PasswordInput.tsx": ["inputCls"],
    "retailer/page.tsx": ["inputCls", "ghostBtn", "cardCls"],
    "retailer/RetailerActions.tsx": ["inputCls", "goldBtn", "ghostBtn"],
    "retailer/PasteLinkForm.tsx": ["inputCls", "goldBtn", "cardCls"],
    "admin/page.tsx": ["goldBtn"],
    "admin/AdminPanel.tsx": ["inputCls", "goldBtn", "ghostBtn"],
    "receipts/verify/page.tsx": ["inputCls", "goldBtn", "ghostBtn"],
    "AddForms.tsx": ["inputCls"],
    "FollowUpWorkflow.tsx": ["inputCls", "goldBtn", "ghostBtn"],
    "RetailerContact.tsx": ["inputCls", "goldBtn", "ghostBtn"],
    "CallPanel.tsx": ["inputCls", "goldBtn"],
    "DisputeResolveCard.tsx": ["inputCls", "goldBtn", "ghostBtn"],
    "ImportPanel.tsx": ["inputCls", "goldBtn"],
    "LiveCall.tsx": ["inputCls", "goldBtn"],
    "PolicyPanel.tsx": ["inputCls", "ghostBtn"],
    "PromisePanel.tsx": ["inputCls", "goldBtn", "ghostBtn"],
    "SettlementBlocks.tsx": ["inputCls", "goldBtn"],
    "BkashReconciliationPanel.tsx": ["inputCls", "goldBtn", "ghostBtn"],
  };
  for (const [p, names] of Object.entries(importers)) {
    const src = app(p);
    for (const n of names) {
      assert.match(src, new RegExp(`import \\{[^}]*\\b${n}\\b[^}]*\\} from "@/lib/ui"`), `${p} imports ${n} from the shared module`);
    }
  }
  assert.match(app("dashboard/ui.tsx"), /export \{ cardCls \} from "@\/lib\/ui"/, "dashboard/ui.tsx re-exports the shared card");
});

test("J-P2-02: no local atom definitions remain (except the StaffBar pill)", () => {
  const allTsx: string[] = [];
  (function walk(dir: string) {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".tsx")) allTsx.push(p);
    }
  })(path.join(process.cwd(), "app"));
  for (const p of allTsx) {
    const src = readSrc(p);
    const rel = path.relative(path.join(process.cwd(), "app"), p);
    // StaffBar's ghostBtn is a genuinely different shape (a rounded
    // pill for the top bar), not a copy of the shared ghost button —
    // it is the one deliberate exception.
    // v0.25.0: StaffBar uses the shared ghost button too (no exception left).
    if (rel === "StaffBar.tsx") assert.match(src, /import \{ ghostBtn as sharedGhost, displayUsername \} from "@\/lib\/ui"/, "StaffBar uses the shared button");
    assert.doesNotMatch(src, /^const (inputCls|goldBtn|ghostBtn) =/m, `${rel} still defines its own atoms`);
  }
});

test("design apply: the landing is flat paper — no glow anywhere, coin recoloured", () => {
  const css = app("globals.css");
  // The page-wide gold wash above the hero is gone.
  assert.doesNotMatch(css, /radial-gradient\(60% 50% at 50% 0%/, "the body gold wash is gone");
  // v0.27.0: the page background is the light neutral token (was warm paper).
  assert.match(css, /body \{\n {2}background: #f4f6f5;/, "the body background is the light neutral page colour");
  // The gold hero glow is gone; the coin itself stays, recoloured.
  assert.doesNotMatch(css, /landing-hero-glow/, "the hero glow class is gone");
  assert.match(app("Landing.tsx"), /<LandingClient/, "the recoloured coin renders in the hero");
  // No blur, no old gold, no glow-shadow on the landing itself.
  const landing = app("page.tsx") + app("Landing.tsx");
  assert.doesNotMatch(landing, /backdrop-blur/, "the landing header is not blurred");
  assert.doesNotMatch(landing, /#d9a441/, "the landing carries no old-gold hex");
  assert.doesNotMatch(landing, /217,164,65/, "the landing carries no old-gold rgba");
  assert.doesNotMatch(landing, /shadow-\[0_8px_24px_rgba/, "the hero buttons carry no gold glow shadow");
  assert.match(landing, /text-accent/, "the landing wordmark accent is deep green");
});
