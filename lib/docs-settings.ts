import { getPool } from "./db.ts";

export interface DocsSettings {
  enabled: boolean;
  startsAt: string | null;
  endsAt: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

export const DEFAULT_DOCS_SETTINGS: DocsSettings = {
  enabled: true,
  startsAt: null,
  endsAt: null,
  updatedAt: null,
  updatedBy: null,
};

/** Pure visibility rule: OFF hides; a set window bounds visibility. */
export function docsVisible(s: DocsSettings, now: Date = new Date()): boolean {
  if (!s.enabled) return false;
  if (s.startsAt && now < new Date(s.startsAt)) return false;
  if (s.endsAt && now > new Date(s.endsAt)) return false;
  return true;
}

export function validateDocsSettings(input: {
  enabled?: unknown;
  startsAt?: unknown;
  endsAt?: unknown;
}): { enabled: boolean; startsAt: string | null; endsAt: string | null } {
  const enabled = input.enabled === true;
  const parse = (v: unknown, name: string): string | null => {
    if (v === null || v === undefined || v === "") return null;
    const d = new Date(String(v));
    if (Number.isNaN(d.getTime())) throw new Error(`${name} must be a valid date-time`);
    return d.toISOString();
  };
  const startsAt = parse(input.startsAt, "startsAt");
  const endsAt = parse(input.endsAt, "endsAt");
  if (startsAt && endsAt && new Date(endsAt) <= new Date(startsAt)) {
    throw new Error("endsAt must be after startsAt");
  }
  return { enabled, startsAt, endsAt };
}

export async function getDocsSettings(): Promise<DocsSettings> {
  try {
    const r = await getPool().query(
      "SELECT enabled, starts_at, ends_at, updated_at, updated_by FROM docs_settings WHERE id = 1"
    );
    const row = r.rows[0];
    if (!row) return { ...DEFAULT_DOCS_SETTINGS };
    const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
    return {
      enabled: Boolean(row.enabled),
      startsAt: iso(row.starts_at),
      endsAt: iso(row.ends_at),
      updatedAt: iso(row.updated_at),
      updatedBy: row.updated_by ?? null,
    };
  } catch {
    // Table not migrated yet (pre-0029 boot): public default, never crash /docs.
    return { ...DEFAULT_DOCS_SETTINGS };
  }
}

export async function setDocsSettings(
  input: { enabled: boolean; startsAt: string | null; endsAt: string | null },
  updatedBy: string
): Promise<DocsSettings> {
  await getPool().query(
    `INSERT INTO docs_settings (id, enabled, starts_at, ends_at, updated_at, updated_by)
     VALUES (1, $1, $2, $3, now(), $4)
     ON CONFLICT (id) DO UPDATE SET enabled = EXCLUDED.enabled,
       starts_at = EXCLUDED.starts_at, ends_at = EXCLUDED.ends_at,
       updated_at = now(), updated_by = EXCLUDED.updated_by`,
    [input.enabled, input.startsAt, input.endsAt, updatedBy]
  );
  return getDocsSettings();
}
