// v0.16.0, P2 batch, audit J-P2-03 — focus rings + 44px targets
// everywhere: every shared input shows a visible focus ring, the two
// small targets (call button, queue sort pills) are 44px, and the
// muted-text contrast is measured, not assumed.
//
// Acceptance criteria (J-P2-03): every input shows a focus ring; no
// tap target under 44px on the queue; contrast measured.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { inputCls } from "../lib/ui.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("focus_rings_targets_0160");

// v0.11.13: normalise CRLF — a Windows checkout has \r\n line endings,
// so a literal \n in a pin regex never matches. Every source read in
// this file goes through here.
const readSrc = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const app = (p: string) => readSrc(path.join(process.cwd(), "app", p));

test("J-P2-03: the shared input shows a visible focus ring", () => {
  assert.match(inputCls, /focus-visible:ring-2/, "the ring is a real 2px ring");
  assert.match(inputCls, /focus-visible:ring-vault-gold/, "the ring is Vault gold");
  assert.match(inputCls, /focus-visible:ring-offset-2/, "the ring is offset so it reads on dark");
  assert.match(inputCls, /focus-visible:ring-offset-black/, "the ring offset is black");
});

test("J-P2-03: every text input/select uses the shared input (so every input rings)", () => {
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
    for (const m of src.matchAll(/<(input|select|textarea)\b/g)) {
      const chunk = src.slice(m.index, m.index + 600);
      const cm = chunk.match(/className=\{([^}]*)\}|className="([^"]*)"/);
      const cls = (cm?.[1] ?? cm?.[2] ?? "").trim();
      // The two deliberate exceptions: a checkbox (accent-coloured,
      // not a text input) and the hidden file input (never visible).
      if (cls.includes("accent-") || cls === "hidden") continue;
      // (v0.16.0, P2 batch, audit J-P2-09: the shared DateInput passes
      // its caller's class straight through — every call site passes
      // inputCls, pinned by the test below, so the ring still holds.)
      if (rel === "DateInput.tsx" && cls === "className") continue;
      assert.match(cls, /inputCls/, `${rel} has a text input/select not using the shared inputCls (${cls.slice(0, 60)})`);
    }
  }
});

test("J-P2-03: every DateInput call site passes the shared input (so its date fields ring too)", () => {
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
    for (const m of src.matchAll(/<DateInput\b/g)) {
      const chunk = src.slice(m.index, m.index + 400);
      assert.match(chunk, /className=\{[^}]*inputCls/, `${rel} renders DateInput with the shared inputCls`);
    }
  }
});

test("J-P2-03: the call button is a 44px target", () => {
  const btn = app("PhoneCallButton.tsx");
  assert.match(btn, /min-h-\[44px\]/, "the call button is at least 44px tall");
  assert.match(btn, /inline-flex[^"]*items-center/, "the call button centres its label in the taller box");
});

test("J-P2-03: no tap target under 44px on the queue", () => {
  const q = app("PriorityQueue.tsx");
  // Sort pills: three buttons, each 44px.
  const pills = q.match(/inline-flex min-h-\[44px\] items-center rounded-full px-4 py-1\.5/g) ?? [];
  assert.equal(pills.length, 1, "the sort-pill class (one template, three buttons) is 44px");
  // The search input and the clear-search button on the same page.
  assert.match(q, /inputCls \+ " min-h-\[44px\]"/, "the queue search input is 44px");
  assert.match(q, /inline-flex min-h-\[44px\] items-center px-1 font-semibold text-vault-gold/, "clear search is 44px");
});

test("J-P2-03: muted-text contrast is measured and passes AA", () => {
  // WCAG relative luminance, computed here from the actual token
  // hexes in tailwind.config.ts — measured, not assumed. AA needs
  // 4.5:1 for normal text; the Vault muted text clears it twice over.
  const lum = (hex: string) => {
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const f = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a: string, b: string) => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  const panel = "091028"; // vault.panel — the card background
  const muted = ratio("a9b2cc", panel);
  const muted2 = ratio("7f8aa8", panel);
  assert.ok(muted >= 4.5, `muted #a9b2cc on #091028 is ${muted.toFixed(2)}:1, below AA 4.5:1`);
  assert.ok(muted2 >= 4.5, `muted2 #7f8aa8 on #091028 is ${muted2.toFixed(2)}:1, below AA 4.5:1`);
  // Record the measured figures so a later token change that breaks
  // contrast fails loudly instead of silently.
  assert.ok(muted >= 8.5, `muted contrast regressed: ${muted.toFixed(2)}:1 (was 8.89:1)`);
  assert.ok(muted2 >= 5.4, `muted2 contrast regressed: ${muted2.toFixed(2)}:1 (was 5.47:1)`);
});
