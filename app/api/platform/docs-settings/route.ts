import { NextResponse } from "next/server";
import { requirePlatformAdminUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { getDocsSettings, setDocsSettings, validateDocsSettings, docsVisible } from "@/lib/docs-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /docs visibility + schedule — PLATFORM ADMIN ONLY.
export async function GET(req: Request) {
  const session = await requirePlatformAdminUser(req);
  if (session instanceof Response) return session;
  const settings = await getDocsSettings();
  return NextResponse.json({ settings, visibleNow: docsVisible(settings) });
}

export async function PUT(req: Request) {
  const session = await requirePlatformAdminUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  try {
    const input = validateDocsSettings(body ?? {});
    const settings = await setDocsSettings(input, `platform:${session.username}`);
    return NextResponse.json({ settings, visibleNow: docsVisible(settings) });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "invalid settings" },
      { status: 400 }
    );
  }
}
