import { createHash } from "node:crypto";

// PromiseProof receipt hashing — server-only (node:crypto). This module
// must never be imported by a client component; webpack cannot bundle
// node:crypto for the browser. The rules engine (lib/rules.ts) stays
// node-free for that reason.

/** SHA-256 over the receipt's own facts, so a receipt can be re-checked
 *  later without trusting the code alone. */
export function receiptHash(
  code: string,
  promiseId: number,
  amount: number,
  promisedDate: string
): string {
  return createHash("sha256")
    .update(`${code}|${promiseId}|${amount}|${promisedDate}`)
    .digest("hex");
}

export function verifyReceiptHash(
  code: string,
  promiseId: number,
  amount: number,
  promisedDate: string,
  hash: string
): boolean {
  return receiptHash(code, promiseId, amount, promisedDate) === hash;
}
