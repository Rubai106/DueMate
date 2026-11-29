import { createHash, timingSafeEqual } from "node:crypto";

// Minimum staff authentication: one shared staff PIN from the environment.
// No PIN is ever hardcoded; without DUEMATE_STAFF_PIN the staff routes stay
// open (demo mode) and warn once in the server log. The login cookie holds
// only a SHA-256 of the PIN — never the PIN itself — and is HttpOnly.

const COOKIE = "duemate_staff";

export function staffPinConfigured(): boolean {
  return Boolean(process.env.DUEMATE_STAFF_PIN);
}

function pinHash(pin: string): string {
  return createHash("sha256").update(pin).digest("hex");
}

let warned = false;

/** Returns null when the request is staff-authorised, otherwise a 401
 *  Response the route should return directly. */
export function requireStaff(req: Request): Response | null {
  if (!staffPinConfigured()) {
    if (!warned) {
      warned = true;
      console.warn(
        "[DueMate] DUEMATE_STAFF_PIN is not set — staff routes are open (demo mode). Set a PIN in .env to lock them."
      );
    }
    return null;
  }
  const cookie = req.headers.get("cookie") ?? "";
  const token = cookie
    .split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith(COOKIE + "="))
    ?.slice(COOKIE.length + 1);
  const expected = pinHash(process.env.DUEMATE_STAFF_PIN as string);
  if (token && token.length === expected.length) {
    if (timingSafeEqual(Buffer.from(token), Buffer.from(expected))) return null;
  }
  return new Response(
    JSON.stringify({ error: "staff PIN required — unlock staff actions first" }),
    { status: 401, headers: { "Content-Type": "application/json" } }
  );
}

export function staffLoggedIn(req: Request): boolean {
  return requireStaff(req) === null;
}

export function checkPin(pin: string): boolean {
  if (!staffPinConfigured()) return false;
  const a = pinHash(pin);
  const b = pinHash(process.env.DUEMATE_STAFF_PIN as string);
  return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

export function staffCookie(pin: string): string {
  return `${COOKIE}=${pinHash(pin)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${60 * 60 * 8}`;
}
