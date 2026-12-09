// Copy-to-clipboard helper (v0.11.16, copy-button fix): Clipboard API
// with a hidden-textarea execCommand fallback, and the real error
// surfaced instead of a generic "try again" or a silent failure.
// The suite runs in plain node with no browser, so the helper is
// tested in isolation with injected fake clipboard/document objects
// (lib/clipboard.ts resolves deps first, globals only after) — plus
// a globals-only case proving the typeof guards, and source-level
// wiring checks for the two buttons that use it (no jsdom in this
// repo, so component clicks cannot run here; the live smoke covers
// the real browser write).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { copyText, type DocumentLike } from "../lib/clipboard.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("clipboard");

function makeFakeDocument(opts: { execResult?: boolean; execThrows?: Error } = {}) {
  const calls: string[] = [];
  const textareas: { value: string; removed: boolean }[] = [];
  const doc: DocumentLike = {
    createElement: (_tag: "textarea") => {
      const ta = {
        value: "",
        style: {} as Record<string, string>,
        focus() {
          calls.push("focus");
        },
        select() {
          calls.push("select");
        },
      };
      // Same object by reference: later writes to ta.value show up here.
      textareas.push(ta as unknown as { value: string; removed: boolean });
      return ta;
    },
    body: {
      appendChild(_el: unknown) {
        calls.push("append");
      },
      removeChild(_el: unknown) {
        calls.push("remove");
        if (textareas.length > 0) textareas[textareas.length - 1].removed = true;
      },
    },
    execCommand(cmd: string) {
      calls.push(`exec:${cmd}`);
      if (opts.execThrows) throw opts.execThrows;
      return opts.execResult ?? true;
    },
  };
  return { doc, calls, textareas };
}

test("clipboard: Clipboard API working — resolves, writes the exact text, never touches the fallback", async () => {
  const written: string[] = [];
  const { doc, calls } = makeFakeDocument();
  await copyText("https://example.test/r/abc123", {
    clipboard: { async writeText(t: string) { written.push(t); } },
    document: doc,
  });
  assert.deepEqual(written, ["https://example.test/r/abc123"]);
  assert.deepEqual(calls, [], "fallback must not run when the Clipboard API succeeds");
});

test("clipboard: clipboard undefined — fallback path copies via hidden textarea and removes it", async () => {
  const { doc, calls, textareas } = makeFakeDocument();
  await copyText("hash-value-xyz", { clipboard: null, document: doc });
  assert.equal(textareas.length, 1);
  assert.equal(textareas[0].value, "hash-value-xyz", "fallback copies the exact text");
  assert.equal(textareas[0].removed, true, "textarea is removed again");
  assert.ok(calls.includes("exec:copy"), "execCommand('copy') runs");
  assert.ok(calls.indexOf("append") < calls.indexOf("exec:copy"), "textarea is in the DOM before the copy");
  assert.ok(calls.indexOf("exec:copy") < calls.indexOf("remove"), "textarea is removed after the copy");
});

test("clipboard: writeText throws — falls back and succeeds, real error not needed on success", async () => {
  const { doc, calls } = makeFakeDocument();
  await copyText("link-value", {
    clipboard: { async writeText(_t: string) { throw new Error("The request is not allowed by the user agent or the platform in the current context."); } },
    document: doc,
  });
  assert.ok(calls.includes("exec:copy"), "fallback runs after the Clipboard API refuses");
});

test("clipboard: writeText throws AND fallback reports failure — rejects with the REAL clipboard error", async () => {
  const { doc } = makeFakeDocument({ execResult: false });
  await assert.rejects(
    () =>
      copyText("link-value", {
        clipboard: { async writeText(_t: string) { throw new Error("NotAllowedError: write blocked outside user gesture"); } },
        document: doc,
      }),
    /NotAllowedError: write blocked outside user gesture/,
    "the rejection must carry the real reason, not a generic message",
  );
});

test("clipboard: writeText throws AND execCommand throws — rejects with the real error, textarea still removed", async () => {
  const { doc, textareas } = makeFakeDocument({ execThrows: new Error("execCommand failed") });
  await assert.rejects(
    () =>
      copyText("link-value", {
        clipboard: { async writeText(_t: string) { throw new Error("NotAllowedError: no permission"); } },
        document: doc,
      }),
    /NotAllowedError: no permission/,
    "the first (Clipboard API) failure is the reported reason",
  );
  assert.equal(textareas[0].removed, true, "textarea is cleaned up even when execCommand throws");
});

test("clipboard: neither clipboard nor document available — rejects saying no clipboard is available", async () => {
  await assert.rejects(
    () => copyText("x", { clipboard: null, document: null }),
    /no clipboard is available/,
  );
});

test("clipboard: no deps in plain node — typeof guards hold, rejects instead of crashing on missing globals", async () => {
  // Node 22 has a global navigator with no clipboard, and no document.
  await assert.rejects(() => copyText("x"), /no clipboard is available/);
});

test("clipboard: buttons are wired to the helper — no bare clipboard call, no silent catch left", async () => {
  const panel = readFileSync(path.join(process.cwd(), "app", "RetailerLinkPanel.tsx"), "utf8");
  assert.match(panel, /from "\.\.\/lib\/clipboard\.ts"/, "panel imports the helper");
  assert.match(panel, /await copyText\(value\)/, "panel copy() uses the helper");
  assert.doesNotMatch(panel, /navigator\.clipboard\.writeText/, "no bare Clipboard API call left in the panel");
  assert.match(panel, /err instanceof Error \? err\.message/, "panel surfaces the real error instead of only a generic message");

  const button = readFileSync(
    path.join(process.cwd(), "app", "dashboard", "promises", "CopyHashButton.tsx"),
    "utf8",
  );
  assert.match(button, /from "\.\.\/\.\.\/\.\.\/lib\/clipboard\.ts"/, "hash button imports the helper");
  assert.match(button, /await copyText\(hash\)/, "hash button uses the helper");
  assert.doesNotMatch(button, /navigator\.clipboard\.writeText/, "no bare Clipboard API call left in the hash button");
  assert.doesNotMatch(button, /catch\s*\{\s*\/\//, "the empty catch (comment-only body) is gone");
  assert.match(button, /setError\(/, "a copy failure sets visible error state");
  assert.match(button, /\{error &&/, "the error is rendered under the button");
});
