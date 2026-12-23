import { NextResponse } from "next/server";
import { hashPassword } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { peekPasswordReset, usePasswordReset } from "@/lib/password-reset";

export const runtime = "nodejs";

// Set a new password from a reset link: POST { token, password }. One answer
// for every unusable link, so a link cannot be used to look for accounts.
export async function POST(req: Request) {
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const token = String(body?.token ?? ""), password = String(body?.password ?? "");
  if (password.length < 8 || password.length > 200) return NextResponse.json({ error: "password must be at least 8 characters" }, { status: 400 });
  // Hashing is slow on purpose, so a made-up token is turned away before it.
  const done = (await peekPasswordReset(token)) && (await usePasswordReset(token, hashPassword(password)));
  if (!done) return NextResponse.json({ error: "this link is invalid, expired or already used — ask for a new one" }, { status: 404 });
  return NextResponse.json({ username: done.username });
}
