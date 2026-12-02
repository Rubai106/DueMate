// Copy to clipboard with a fallback and honest errors (v0.11.16,
// copy-button fix).
//
// The old code in RetailerLinkPanel and CopyHashButton called bare
// `navigator.clipboard.writeText` with no fallback: when the browser
// blocks the Clipboard API (no permission, non-secure context, or the
// write landing outside the click gesture after an awaited network
// round-trip) the copy silently failed — or, in the panel, failed
// with a generic message that threw the real error away.
//
// copyText() tries, in order:
//   1. navigator.clipboard.writeText (the modern API), and
//   2. a hidden <textarea> + document.execCommand("copy"), executed
//      synchronously — the legacy path browsers still allow where the
//      async Clipboard API refuses.
// If both fail it rejects with an Error whose message carries the
// real underlying reason, so the caller can show it to the user
// instead of swallowing it.
//
// Testable in plain node (the suite runs in plain node, no browser):
// the browser APIs are resolved from `deps` first and only then from
// the globals, guarded by typeof checks — so tests inject fake
// clipboard/document objects instead of needing a DOM. Nothing here
// touches the DOM at import time.
export interface ClipboardLike {
  writeText(text: string): Promise<void>;
}

export interface TextareaLike {
  value: string;
  style: Record<string, string>;
  focus(): void;
  select(): void;
  setSelectionRange?(start: number, end: number): void;
}

export interface DocumentLike {
  createElement(tag: "textarea"): TextareaLike;
  body: {
    appendChild(el: unknown): void;
    removeChild(el: unknown): void;
  };
  execCommand(command: string): boolean;
}

export interface CopyDeps {
  clipboard?: ClipboardLike | null;
  document?: DocumentLike | null;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// Legacy fallback: select the text in a hidden textarea and copy it
// synchronously. Returns true when the browser reports the copy
// succeeded. The textarea is always removed again, even on failure.
function fallbackCopy(text: string, doc: DocumentLike): boolean {
  const ta = doc.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.top = "0";
  ta.style.left = "0";
  ta.style.opacity = "0";
  doc.body.appendChild(ta);
  try {
    ta.focus();
    ta.select();
    ta.setSelectionRange?.(0, text.length);
    return doc.execCommand("copy");
  } finally {
    doc.body.removeChild(ta);
  }
}

export async function copyText(text: string, deps: CopyDeps = {}): Promise<void> {
  const clipboard =
    deps.clipboard ??
    (typeof navigator !== "undefined" ? (navigator.clipboard ?? null) : null);
  const doc =
    deps.document ??
    (typeof document !== "undefined" ? (document as unknown as DocumentLike) : null);

  const failures: string[] = [];

  if (clipboard) {
    try {
      await clipboard.writeText(text);
      return;
    } catch (err) {
      // The Clipboard API refused (permission, gesture, context) —
      // fall through to the legacy path instead of failing outright.
      failures.push(errorMessage(err));
    }
  }

  if (doc) {
    try {
      if (fallbackCopy(text, doc)) return;
      failures.push("the browser reported the copy did not happen");
    } catch (err) {
      failures.push(errorMessage(err));
    }
  }

  if (!clipboard && !doc) {
    throw new Error("Could not copy automatically — no clipboard is available in this browser.");
  }
  // Surface the real reason (first failure) so the caller can show
  // it instead of a generic "try again".
  throw new Error(`Could not copy automatically — ${failures[0]}. Try selecting and copying it manually.`);
}
