// Tesseract invocation for the khata import (v0.17.0, final
// transformation, audit F-04).
//
// The route calls runTesseract with the defaults; tests call it
// directly with a small timeoutMs and a fake `tesseract` on PATH.
import { execFile } from "node:child_process";

/** How long Tesseract may run on one image before it is killed (60 s). */
export const OCR_TIMEOUT_MS = 60_000;

/** Run Tesseract on a PNG file and return its TSV output — or null
 *  when OCR fails for any reason (binary missing, timeout, bad
 *  image). A timeout kills the process outright (SIGKILL, not the
 *  default SIGTERM) so a hung Tesseract can never linger and hold
 *  the request open. The caller owns the input file and its cleanup. */
export function runTesseract(pngPath: string, opts?: { timeoutMs?: number }): Promise<string | null> {
  return new Promise((resolve) => {
    const adapter=process.env.NODE_TEST_CONTEXT?process.env.DUEMATE_OCR_TEST_ADAPTER:undefined;
    execFile(
      adapter?process.execPath:"tesseract",
      [...(adapter?[adapter]:[]),pngPath, "stdout", "-l", "ben+eng", "--psm", "6", "tsv"],
      {
        maxBuffer: 8 * 1024 * 1024,
        timeout: opts?.timeoutMs ?? OCR_TIMEOUT_MS,
        killSignal: "SIGKILL",
      },
      (err, stdout) => resolve(err ? null : stdout)
    );
  });
}
