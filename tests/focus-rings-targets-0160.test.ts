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

// v0.11.13: normalise CRLF — a Windows checkout has \r\n line endings,
// so a literal \n in a pin regex never matches. Every source read in
// this file goes through here.
const readSrc = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const app = (p: string) => readSrc(path.join(process.cwd(), "app", p));

test("J-P2-03: the shared input shows a visible focus ring", () => {
  assert.match(inputCls, /focus-visible:ring-2/, "the ring is a real 2px ring");
  assert.match(inputCls, /focus-visible:ring-vault-gold/, "the ring is Vault gold");
  assert.match(inputCls, /focus-visible:ring-offset-2/, "the ring is offset so it reads on dark");
  // v0.27.0: the page colour is the light neutral #f4f6f5 (was warm paper #f7f4ec).
  assert.match(inputCls, /focus-visible:ring-offset-\[#f4f6f5\]/, "the ring offset is the page colour");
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
      if (rel === "DateInput.tsx" && cls.startsWith("className")) continue;
      // v0.28.0: hidden inputs carry a form value and are never focusable.
      if (/^<input type="hidden"/.test(chunk)) continue;
      // A radio drawn as a pill: the input is visually hidden, so its label must show the ring.
      if (/^<input type="radio"/.test(chunk) && cls === "sr-only") {
        assert.match(src.slice(Math.max(0, m.index! - 500), m.index), /has-\[:focus-visible\]:ring-2/, `${rel}: the pill around a hidden radio shows focus`);
        continue;
      }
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

// v0.25.0: the Call button is on the follow-up page (tel: link); the
// automated-call button was removed with the dispatch UI.
test("J-P2-03: the call button is a 44px target", () => {
  const btn = app("FollowUpWorkflow.tsx");
  assert.match(btn, /inline-flex min-h-12 items-center rounded-md bg-vault-gold[^"]*">Call retailer/, "the Call retailer link is at least 44px tall and centred");
});

test("J-P2-03: no tap target under 44px on the queue", () => {
  // v0.25.0: one ordered list (no sort pills); every action is 44px.
  const q = app("dashboard/queue/page.tsx");
  assert.match(q, /className=\{ghostBtn \+ " min-h-11"\}>Search/, "the search button is 44px");
  assert.match(q, /inline-flex min-h-11 items-center"\} href="\/dashboard\/queue">Show all/, "show all is 44px");
  // v0.26.0: the row action is the shared kit button (min-h-11).
  assert.match(q, /className=\{secondaryBtn\}>Follow up</, "each row's Follow up action is 44px");
  assert.match(readFileSync(new URL("../app/dashboard/kit.tsx", import.meta.url), "utf8"), /const BTN = "inline-flex min-h-11/, "the kit button is 44px");
  assert.doesNotMatch(q, /min-h-(?:9|10)\b/, "no smaller tap target on the queue");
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
  // v0.27.0: measured from the token hexes in tailwind.config.ts itself, so
  // a palette change is re-measured instead of passing on stale constants.
  const cfg = readFileSync(new URL("../tailwind.config.ts", import.meta.url), "utf8");
  const tok = (re: RegExp) => (cfg.match(re)?.[1] ?? "").toLowerCase();
  const panel = tok(/\bsurface: "#([0-9a-fA-F]{6})"/); // the card background
  const page = tok(/\bpaper: "#([0-9a-fA-F]{6})"/); // the page background
  const mutedHex = tok(/\bmuted: "#([0-9a-fA-F]{6})"/);
  const muted2Hex = tok(/\bmuted2: "#([0-9a-fA-F]{6})"/);
  assert.equal([panel, page, mutedHex, muted2Hex].every((h) => h.length === 6), true, "the four tokens are read from the config");
  const muted = ratio(mutedHex, panel);
  const muted2 = ratio(muted2Hex, panel);
  assert.ok(muted >= 4.5, `muted #${mutedHex} on #${panel} is ${muted.toFixed(2)}:1, below AA 4.5:1`);
  assert.ok(muted2 >= 4.5, `muted2 #${muted2Hex} on #${panel} is ${muted2.toFixed(2)}:1, below AA 4.5:1`);
  // On the page background too (muted text sits on the page in headers).
  assert.ok(ratio(mutedHex, page) >= 4.5, `muted on the page is ${ratio(mutedHex, page).toFixed(2)}:1, below AA`);
  assert.ok(ratio(muted2Hex, page) >= 4.5, `muted2 on the page is ${ratio(muted2Hex, page).toFixed(2)}:1, below AA`);
  // Record the measured figures so a later token change that breaks
  // contrast fails loudly instead of silently (v0.27.0: 6.38:1 and 5.65:1 on white).
  assert.ok(muted >= 5.8, `muted contrast regressed: ${muted.toFixed(2)}:1`);
  assert.ok(muted2 >= 5.0, `muted2 contrast regressed: ${muted2.toFixed(2)}:1`);
});
