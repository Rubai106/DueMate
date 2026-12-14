import { NextResponse } from "next/server";
import { listInvoicesPage, INVOICES_DEFAULT_LIMIT, INVOICES_MAX_LIMIT } from "@/lib/db";
import { verifyPartnerKey } from "@/lib/partner";
import { DEFAULT_MARKET, wholeMajorToMinor } from "@/lib/market";

export const runtime = "nodejs";

// Partner API v1 (v0.23.1): READ-ONLY, tenant-scoped invoice list.
// Auth: `Authorization: Bearer dm_live_…` (or `x-api-key`). The key
// decides the tenant — there is no distributor parameter to tamper
// with, and no write verb exists on this route at all. Amounts are
// integer minor units (paisa) with the currency stated; the ledger's
// whole-taka integers are converted, never rounded. See
// docs/PARTNER-INTEGRATION.md and docs/openapi-partner.yaml.
export async function GET(req: Request) {
  const auth = req.headers.get("authorization") ?? "";
  const raw = auth.toLowerCase().startsWith("bearer ")
    ? auth.slice(7).trim()
    : req.headers.get("x-api-key");
  const key = await verifyPartnerKey(raw);
  if (!key || !key.scopes.includes("invoices:read")) {
    return NextResponse.json({ error: "invalid or revoked partner key" }, { status: 401 });
  }
  const params = new URL(req.url).searchParams;
  const rawLimit = Number.parseInt(params.get("limit") ?? "", 10);
  const rawOffset = Number.parseInt(params.get("offset") ?? "", 10);
  const limit = Number.isFinite(rawLimit)
    ? Math.min(INVOICES_MAX_LIMIT, Math.max(1, rawLimit))
    : INVOICES_DEFAULT_LIMIT;
  const offset = Number.isFinite(rawOffset) ? Math.max(0, rawOffset) : 0;
  const { rows, total } = await listInvoicesPage(key.distributorId, limit, offset);
  return NextResponse.json({
    data: rows.map((r) => ({
      id: r.id,
      number: r.number,
      shop_id: r.shop_id,
      amount_minor: wholeMajorToMinor(Number(r.amount), DEFAULT_MARKET),
      currency: DEFAULT_MARKET.currency,
      due_date: r.due_date,
      status: r.status,
    })),
    page: { limit, offset, total },
    market: DEFAULT_MARKET.code,
  });
}
