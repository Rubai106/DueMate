// Minimal .env loader for plain-Node scripts (v0.11.3).
//
// Problem it fixes: `node prisma/seed.mjs` is a plain Node script, and
// plain Node does NOT read `.env` — only Next.js does. So a deployer
// who followed the docs (copy .env.example to .env, set
// DUEMATE_ADMIN_PASSWORD, run `npm run seed`) silently got no admin
// account: bootstrapAdmin saw an empty process.env and logged "no
// administrator exists yet". The login page then said the same thing
// and the deployer was locked out of their own fresh install.
//
// This loader is called at the top of prisma/seed.mjs so the seed
// sees the file. It is deliberately small and dependency-free:
//   - a missing .env is a no-op (Render has no .env file — its vars
//     are real environment — and the seed must keep working there);
//   - a variable already present in the environment always wins, so
//     a real deployment can never be overridden by a stray file;
//   - lines are `KEY=value`, with optional `export ` prefix, `#`
//     comments, blank lines, and single/double-quoted values;
//   - anything else (a line with no `=`, a bad key) is ignored
//     rather than crashing the seed.
//
// It is NOT a full dotenv replacement: no multiline values, no
// variable expansion (`$OTHER`), no `KEY=` with a trailing comment
// stripped. The repo's own .env.example needs none of those, and a
// value that needs them belongs in the real environment instead.

import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

/** A key is `A-Z0-9_` starting with a letter or underscore. */
const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Parse one line of a .env file. Returns [key, value] or null. */
export function parseEnvLine(line) {
  let s = line.trim();
  if (!s || s.startsWith("#")) return null;
  if (s.startsWith("export ")) s = s.slice("export ".length).trim();
  const eq = s.indexOf("=");
  if (eq <= 0) return null;
  const key = s.slice(0, eq).trim();
  if (!KEY_RE.test(key)) return null;
  let value = s.slice(eq + 1).trim();
  // Strip one matching pair of quotes. Anything inside is literal.
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
  ) {
    value = value.slice(1, -1);
  }
  return [key, value];
}

/**
 * Load `.env` (default: `<cwd>/.env`) into `env` — by default
 * process.env — without overriding anything already set. Returns the
 * number of variables added. A missing file adds zero and does not
 * throw. Pass an explicit file path to load a different file (tests).
 */
export function loadEnvFile(env = process.env, file = path.join(process.cwd(), ".env")) {
  if (!existsSync(file)) return 0;
  let added = 0;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const parsed = parseEnvLine(line);
    if (!parsed) continue;
    const [key, value] = parsed;
    if (env[key] === undefined) {
      env[key] = value;
      added += 1;
    }
  }
  return added;
}
