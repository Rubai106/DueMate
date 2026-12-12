import { requireStaffUser } from "@/lib/auth";
import { IMPORT_TEMPLATE_CSV } from "@/lib/importRows";
import { csvResponse } from "@/lib/csv";

export const runtime = "nodejs";

// v0.22.0 — the standard invoice import template (header row only).
export async function GET(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  return csvResponse("duemate-invoice-import-template.csv", "﻿" + IMPORT_TEMPLATE_CSV);
}
