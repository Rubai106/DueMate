// Every recorded conversation of one workspace, one row per event, from the
// four places they are kept:
//   follow_up_reviews  a call or meeting written down by staff
//   field_visits       a visit to the shop
//   ai_calls           an AI call: planned, cancelled, unanswered or finished
//   calls              a call placed by the older automatic calling service
// The same event is never counted twice:
//   - accepting an AI call's result also writes a follow-up review with the
//     call's own key, and only the call is listed;
//   - a visit written on a bill is saved as a review and as a visit in one
//     transaction, and only the visit is listed.
// Read only. A row is what was heard or written down, never money.
import { getPool } from "./db.ts";
import { addDaysISO } from "./date-input.ts";
import type { Line } from "./ai-call/labels.ts";

export const CALLS_PER_PAGE = 50;
export type Kind = "ai" | "staff" | "visit";
export type Group = "date" | "paid" | "problem" | "no" | "later" | "talked" | "none" | "notmade";
export type RowTone = "warn" | "stop" | "info" | "muted";
type Source = "f" | "v" | "a" | "c";

export const GROUPS: { key: Group; label: string; tone: RowTone }[] = [
  { key: "date", label: "Offered a date", tone: "info" }, { key: "paid", label: "Say they paid", tone: "warn" },
  { key: "problem", label: "Problem, or want a person", tone: "stop" }, { key: "no", label: "Said no", tone: "stop" },
  { key: "later", label: "Asked for another day", tone: "muted" }, { key: "talked", label: "Talked, nothing agreed", tone: "muted" },
  { key: "none", label: "Nobody reached", tone: "muted" }, { key: "notmade", label: "Call did not happen", tone: "muted" },
];

// "<source>:<code>" → group and plain words. What the shop said is reported
// as said: "They offered", "They say they paid".
const RESULT: Record<string, [Group | null, string]> = {
  "f:proposed": ["date", "They offered"], "f:accepted": ["date", "They said yes to"], "f:payment_reported": ["paid", "They say they paid"],
  "f:dispute": ["problem", "They say the bill is wrong"], "f:help": ["problem", "They asked for a person"], "f:stop": ["no", "They asked not to be contacted"],
  "f:declined": ["no", "They did not want to talk about it"], "f:callback": ["later", "They asked for another day"], "f:discussed": ["talked", "Talked, nothing agreed"],
  "f:proposal": ["talked", "Talked about the terms"], "f:contact_changed": ["talked", "They changed how to reach them"], "f:identity_failed": ["talked", "Not sure who answered, so nothing was shared"],
  "f:missed": ["none", "No answer"], "f:unavailable": ["none", "The person was not there"],
  "v:proposed_date": ["date", "They offered"], "v:payment_reported": ["paid", "They say they paid"], "v:disputed": ["problem", "They say the bill is wrong"],
  "v:return_claimed": ["problem", "They say goods were returned"], "v:wrong_shop": ["problem", "They say it is not their bill"], "v:asked_for_owner": ["problem", "They want to talk to the owner"],
  "v:refused": ["no", "They refused to pay"], "v:discussed": ["talked", "Talked, no amount or date"], "v:other": ["talked", "Other, see the note"], "v:not_available": ["none", "Shop closed, or owner not there"],
  "a:proposal": ["date", "They offered"], "a:payment_reported": ["paid", "They say they paid"], "a:dispute": ["problem", "They say the bill is wrong"],
  "a:cash_same": ["paid", "The cash matches. They say they gave"], "a:cash_differs": ["problem", "The cash does not match. They say they gave"], "a:cash_wrong": ["problem", "They say the cash we wrote down is wrong"], "a:human_requested": ["problem", "They asked for a person"],
  "a:contact_declined": ["no", "They asked not to be called"], "a:callback_requested": ["later", "They asked for another time"], "a:wrong_person": ["talked", "The wrong person answered"],
  "a:unclear": ["talked", "No clear answer"], "a:hung_up": ["talked", "They hung up before the end"], "a:no_response": ["none", "Answered, but nobody spoke"],
  "a:no_answer": ["none", "No answer"], "a:busy": ["none", "The line was busy"], "a:declined": ["none", "The call was rejected"], "a:unreachable": ["none", "The phone could not be reached"],
  "a:failed": ["talked", "The call broke off, result unknown"], "a:completed": ["talked", "No clear answer"], "a:cancelled": ["notmade", "Cancelled, no call was made"], "a:cut": ["talked", "The call was cut off"],
  "a:scheduled": [null, "Planned"], "a:live": [null, "Calling now"],
  "c:promise_locked": ["date", "They agreed a date"], "c:promise_blocked": ["talked", "They offered a date that could not be accepted"], "c:dispute": ["problem", "They say the bill is wrong"],
  "c:opted_out": ["no", "They asked not to be called"], "c:completed": ["talked", "The call ended, nothing agreed"], "c:no_answer": ["none", "No answer"], "c:busy": ["none", "The line was busy"],
  "c:not_placed": ["notmade", "The call could not be placed"], "c:failed": ["talked", "The call broke off, result unknown"], "c:live": [null, "Calling now"],
};
const of = (code: string): [Group | null, string] => RESULT[code] ?? ["talked", "Recorded, result not known"];
const codesOf = (g: Group) => Object.keys(RESULT).filter((k) => RESULT[k][0] === g);

export interface CallFilter { kind?: Kind | "planned"; result?: Group; day?: string; q?: string }
export interface CallRow {
  key: string; id: number; kind: Kind; shopId: number; shop: string; invoiceId: number | null; number: string | null;
  /** When it happened; for a planned call, when it is due. */
  at: string; day: string; who: string; how: string; group: Group | null; tone: RowTone; result: string;
  amount: number | null; /** The date the shop named. */ date: string | null; /** The day we chose to try again. */ next: string | null; note: string | null; review: { text: string; tone: "ok" | "warn" | "info" | "muted"; href?: string } | null;
  lines: Line[]; seconds: number | null; planned: boolean; live: boolean;
}

// $1 = the workspace, everywhere. `happened`: a contact was really tried, so a
// planned, cancelled or never placed call is not one.
const EVENTS = `
  SELECT 'f' AS src, r.id::bigint AS id, CASE WHEN r.channel IN ('in_person','visit') THEN 'visit' ELSE 'staff' END AS kind, i.shop_id, r.invoice_id, r.created_at AS at,
    'f:' || r.result AS code, true AS happened, false AS planned, r.actor_id AS user_id,
    CASE WHEN r.channel='in_person' AND r.initiated_by='retailer' THEN 'They came to us' WHEN r.channel='in_person' THEN 'In person' WHEN r.channel='visit' THEN 'Visit'
         WHEN r.initiated_by='retailer' THEN 'They called us' ELSE 'Phone' END AS how,
    coalesce(r.amount, p.amount) AS amount, p.promised_date::text AS date, r.review_on::text AS next_on, coalesce(nullif(r.detail,''), nullif(r.note,'')) AS note,
    p.status AS proposal, NULL::text AS review, NULL::int AS seconds
  FROM follow_up_reviews r JOIN invoices i ON i.id=r.invoice_id LEFT JOIN commitment_proposals p ON p.id=r.proposal_id AND p.distributor_id=$1
  WHERE r.distributor_id=$1
    AND NOT EXISTS (SELECT 1 FROM ai_calls a WHERE a.distributor_id=$1 AND a.invoice_id=r.invoice_id AND a.review_key=r.request_key)
    AND NOT (r.channel IS NOT DISTINCT FROM 'visit' AND EXISTS (SELECT 1 FROM field_visits v
      WHERE v.distributor_id=$1 AND v.shop_id=i.shop_id AND v.invoice_id=r.invoice_id AND v.recorded_by=r.actor_id AND v.created_at=r.created_at))
  UNION ALL
  SELECT 'v', v.id, 'visit', v.shop_id, v.invoice_id, v.created_at, 'v:' || v.outcome, true, false, v.recorded_by, 'Visit',
    v.proposed_amount, v.proposed_date::text, NULL, nullif(v.note,''), NULL, CASE WHEN v.reviewed_at IS NULL THEN 'open' ELSE 'reviewed' END, NULL
  FROM field_visits v WHERE v.distributor_id=$1
  UNION ALL
  SELECT 'a', a.id, 'ai', a.shop_id, a.invoice_id,
    CASE WHEN a.status='scheduled' THEN a.scheduled_for ELSE coalesce(a.dialled_at, least(a.scheduled_for, a.ended_at)) END,
    'a:' || CASE WHEN a.status IN ('calling','ringing','connected') THEN 'live'
                 WHEN a.brief->>'kind'='cash' AND a.outcome='payment_reported' THEN 'cash_same'
                 WHEN a.brief->>'said' IS NOT NULL AND a.outcome='dispute' THEN CASE WHEN a.outcome_amount IS NULL THEN 'cash_wrong' ELSE 'cash_differs' END
                 WHEN a.outcome IS NOT NULL THEN a.outcome
                 WHEN a.status='cancelled' AND a.connected_at IS NOT NULL THEN 'cut' ELSE a.status END,
    a.dialled_at IS NOT NULL, a.status='scheduled', a.scheduled_by, 'Phone', a.outcome_amount,
    a.outcome_date::text, r.review_on::text, coalesce(a.outcome_words, a.status_note), p.status, a.review,
    CASE WHEN a.connected_at IS NOT NULL AND a.ended_at IS NOT NULL THEN round(extract(epoch FROM a.ended_at - a.connected_at))::int END
  FROM ai_calls a LEFT JOIN follow_up_reviews r ON r.distributor_id=$1 AND r.invoice_id=a.invoice_id AND r.request_key=a.review_key
    LEFT JOIN commitment_proposals p ON p.id=r.proposal_id AND p.distributor_id=$1
  WHERE a.distributor_id=$1
  UNION ALL
  SELECT 'c', c.id, 'ai', c.shop_id, c.invoice_id, c.created_at,
    'c:' || CASE WHEN c.outcome IN ('promise_locked','promise_blocked','dispute','opted_out') THEN c.outcome
                 WHEN c.twilio_sid='' THEN 'not_placed' WHEN c.outcome='no_answer' OR c.status='no-answer' THEN 'no_answer' WHEN c.status='busy' THEN 'busy'
                 WHEN c.outcome='failed' OR c.status IN ('failed','canceled') THEN 'failed' WHEN c.outcome='completed' OR c.status='completed' THEN 'completed'
                 WHEN c.created_at > now() - interval '1 hour' THEN 'live' ELSE 'unknown' END,
    c.twilio_sid<>'', false, NULL, 'Phone', NULL, NULL, NULL, NULL, NULL, NULL, nullif(c.duration,0)
  FROM calls c JOIN shops cs ON cs.id=c.shop_id AND cs.distributor_id=$1`;
const FROM = `FROM (${EVENTS}) e JOIN shops s ON s.id=e.shop_id AND s.distributor_id=$1 LEFT JOIN invoices i ON i.id=e.invoice_id`;

/** The search and the chosen day; kind and result are added where needed. */
function base(tenant: number, f: CallFilter) {
  const args: unknown[] = [tenant]; let where = "WHERE true";
  if (f.q) { args.push(`%${f.q.normalize("NFC").toLowerCase().replace(/[\\%_]/g, "\\$&")}%`); where += ` AND (lower(s.name) LIKE $${args.length} OR lower(i.number) LIKE $${args.length})`; }
  if (f.day) { args.push(f.day); where += ` AND e.happened AND (e.at AT TIME ZONE 'Asia/Dhaka')::date = $${args.length}::date`; }
  return { args, where };
}
function narrowed(tenant: number, f: CallFilter) {
  const b = base(tenant, f);
  if (f.kind === "planned") b.where += " AND e.planned";
  else if (f.kind) { b.args.push(f.kind); b.where += ` AND e.kind=$${b.args.length}`; }
  if (f.result) { // a code this list does not know is counted under "talked", so it is found there too
    const talked = f.result === "talked";
    b.args.push(talked ? Object.keys(RESULT).filter((k) => RESULT[k][0] !== "talked") : codesOf(f.result));
    b.where += ` AND e.code ${talked ? "<> ALL" : "= ANY"}($${b.args.length}::text[])`;
  }
  return b;
}

export interface CallCounts { total: number; kinds: Record<"all" | Kind | "planned", number>; results: Record<Group, number> }
/** Tabs are counted inside the chosen result, results inside the chosen tab,
 *  so every number is the length of the list it opens. */
export async function callCounts(tenant: number, f: CallFilter = {}): Promise<CallCounts> {
  // Planned calls have not happened on any day, so that tab leaves the day out.
  if (f.day) {
    const [day, all] = await Promise.all([countIn(tenant, f), countIn(tenant, { ...f, day: undefined })]);
    return { ...day, kinds: { ...day.kinds, planned: all.kinds.planned } };
  }
  return countIn(tenant, f);
}
async function countIn(tenant: number, f: CallFilter): Promise<CallCounts> {
  const { args, where } = base(tenant, f);
  const rows = (await getPool().query(`SELECT e.kind, e.planned, e.code, count(*)::int AS n ${FROM} ${where} GROUP BY 1,2,3`, args)).rows as { kind: Kind; planned: boolean; code: string; n: number }[];
  const inKind = (r: (typeof rows)[number], k?: CallFilter["kind"]) => !k || (k === "planned" ? r.planned : r.kind === k);
  const inResult = (r: (typeof rows)[number], g?: Group) => !g || of(r.code)[0] === g;
  const sum = (k?: CallFilter["kind"], g?: Group) => rows.reduce((n, r) => (inKind(r, k) && inResult(r, g) ? n + r.n : n), 0);
  return { total: sum(f.kind, f.result),
    kinds: { all: sum(undefined, f.result), ai: sum("ai", f.result), staff: sum("staff", f.result), visit: sum("visit", f.result), planned: sum("planned", f.result) },
    results: Object.fromEntries(GROUPS.map((g) => [g.key, sum(f.kind, g.key)])) as Record<Group, number> };
}

type Raw = { src: Source; id: string; kind: Kind; shop_id: number; shop: string; invoice_id: number | null; number: string | null; at: Date; day: string; code: string; username: string | null;
  how: string; amount: number | null; date: string | null; next_on: string | null; note: string | null; proposal: string | null; review: string | null; seconds: number | null; planned: boolean };
const PROPOSAL: Record<string, CallRow["review"]> = { awaiting_retailer: { text: "Waiting for the shop to confirm", tone: "info" }, confirmed: { text: "The shop confirmed", tone: "ok" },
  declined: { text: "The shop said no", tone: "muted" }, withdrawn: { text: "Withdrawn", tone: "muted" }, superseded: { text: "Replaced by new terms", tone: "muted" }, expired: { text: "Ran out unanswered", tone: "muted" } };
function reviewOf(r: Raw): CallRow["review"] {
  if (r.src === "a" && r.review === "open") return { text: "Waiting for you", tone: "warn", href: `/dashboard/follow-up/${r.invoice_id}#ai-call` };
  if (r.src === "a" && r.review === "dismissed") return { text: "Dismissed", tone: "muted" };
  if (r.proposal) return PROPOSAL[r.proposal] ?? null;
  if (r.src === "a" && r.review === "applied") return { text: "Reviewed", tone: "ok" };
  if (r.src === "v") return r.review === "open" ? { text: "Owner has not checked", tone: "warn", href: "/dashboard/routes#visits" } : { text: "Checked", tone: "ok" };
  return null;
}

/** Newest first. A bigger `limit` is for the CSV file: it leaves the conversations out. */
export async function callHistory(tenant: number, f: CallFilter = {}, page = 1, limit = CALLS_PER_PAGE): Promise<CallRow[]> {
  const { args, where } = narrowed(tenant, f), pool = getPool();
  const raw = (await pool.query(`SELECT e.*, s.name AS shop, i.number, u.username, to_char(e.at AT TIME ZONE 'Asia/Dhaka','YYYY-MM-DD') AS day
    ${FROM} LEFT JOIN users u ON u.id=e.user_id ${where} ORDER BY e.at DESC, e.src, e.id DESC LIMIT $${args.length + 1} OFFSET $${args.length + 2}`,
    [...args, limit, (Math.max(1, page) - 1) * limit])).rows as Raw[];
  // The written conversations, only for the rows on this page.
  const said = new Map<string, Line[]>(), ids = (s: Source) => raw.filter((r) => r.src === s).map((r) => Number(r.id));
  if (limit <= CALLS_PER_PAGE) {
    for (const r of (await pool.query("SELECT id, transcript FROM ai_calls WHERE distributor_id=$1 AND id=ANY($2::int[]) AND transcript IS NOT NULL", [tenant, ids("a")])).rows)
      if (Array.isArray(r.transcript)) said.set(`a${r.id}`, r.transcript.map((l: Line) => ({ who: l.who, text: l.text, ...(l.silent && { silent: true }) })));
    for (const r of (await pool.query("SELECT c.id, c.history FROM calls c JOIN shops s ON s.id=c.shop_id WHERE s.distributor_id=$1 AND c.id=ANY($2::int[])", [tenant, ids("c")])).rows) {
      let turns: { role: string; content: string }[] = []; try { turns = JSON.parse(r.history); } catch { /* unreadable: no conversation to show */ }
      if (Array.isArray(turns) && turns.length) said.set(`c${r.id}`, turns.map((t) => ({ who: t.role === "assistant" ? "ai" as const : "retailer" as const, text: String(t.content ?? "") })));
    }
  }
  return raw.map((r) => {
    const [group, result] = of(r.code);
    return { key: r.src + r.id, id: Number(r.id), kind: r.kind, shopId: r.shop_id, shop: r.shop, invoiceId: r.invoice_id, number: r.number, at: r.at.toISOString(), day: r.day,
      who: r.src === "a" ? "AI call" : r.src === "c" ? "Automatic call" : r.username ?? "Staff", how: r.how, group, tone: GROUPS.find((g) => g.key === group)?.tone ?? "info", result,
      amount: r.amount === null ? null : Number(r.amount), date: r.date, next: r.next_on, note: r.note, review: reviewOf(r), lines: said.get(r.src + r.id) ?? [], seconds: r.seconds, planned: r.planned, live: r.code.endsWith(":live") };
  });
}

/** Calls and visits that really happened (also when nobody answered) on each
 *  of the last `days` days, today included, inside the same filters. */
export async function callsPerDay(tenant: number, today: string, f: CallFilter = {}, days = 14): Promise<{ day: string; ai: number; staff: number; visit: number }[]> {
  const { args, where } = narrowed(tenant, { ...f, day: undefined }), from = addDaysISO(today, 1 - days);
  const rows = (await getPool().query(`SELECT to_char(e.at AT TIME ZONE 'Asia/Dhaka','YYYY-MM-DD') AS day, e.kind, count(*)::int AS n ${FROM} ${where} AND e.happened
      AND (e.at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $${args.length + 1}::date AND $${args.length + 2}::date GROUP BY 1,2`, [...args, from, today])).rows as { day: string; kind: Kind; n: number }[];
  return Array.from({ length: days }, (_, k) => {
    const day = addDaysISO(from, k), n = (kind: Kind) => rows.find((r) => r.day === day && r.kind === kind)?.n ?? 0;
    return { day, ai: n("ai"), staff: n("staff"), visit: n("visit") };
  });
}

/** Filters from the address: anything not on the lists is ignored. */
export function readCallFilter(sp: Record<string, string | string[] | undefined>): CallFilter {
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string).trim() : "");
  const day = one("day"), real = /^\d{4}-\d{2}-\d{2}$/.test(day) && addDaysISO(day, 0) === day;
  return { kind: (["ai", "staff", "visit", "planned"] as const).find((k) => k === one("kind")), result: GROUPS.find((g) => g.key === one("result"))?.key,
    day: real ? day : undefined, q: one("q").replace(/\0/g, "").slice(0, 80) || undefined };
}
