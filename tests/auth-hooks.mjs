// Module customization hook so route handlers can be imported under
// plain node --test (test-only): "next/server" maps to the local
// NextResponse stub, and the "@/..." tsconfig alias maps to the repo
// root (adding the .ts/.tsx extension the alias omits). Registered by
// tests/auth.test.ts via node:module register() before any route import.
import { pathToFileURL, fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "next/server") {
    return {
      url: pathToFileURL(path.join(root, "tests", "next-server-stub.mjs")).href,
      shortCircuit: true,
    };
  }
  if (specifier.startsWith("@/")) {
    let p = path.join(root, specifier.slice(2));
    if (!existsSync(p) && existsSync(`${p}.ts`)) p += ".ts";
    if (!existsSync(p) && existsSync(`${p}.tsx`)) p += ".tsx";
    return { url: pathToFileURL(p).href, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
