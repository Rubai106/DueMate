// Automated Bangla calls: schedule, dial-time check, live status, result.
//
// Who does what:
// - The calling station (labs/ai-call) is a PC with a browser and a calling
//   server. It asks DueMate for a due call, places it and reports what it
//   HEARD. It never says what the result is.
// - DueMate replays what was heard through the same conversation rules
//   (dialogue.mjs) and works out the result itself.
// - A stop request, a dispute and a request for a person take effect at once:
//   the AI has just told the retailer so. Everything else waits for staff,
//   and is saved through saveReview like any other follow-up. A proposal
//   still needs the retailer's own confirmation on their link.
//
// Sample workspaces only: the station rings a registered test phone, not the
// retailer's number, so a result must never enter a real business's records.
import { randomUUID, timingSafeEqual, createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { getPool, withTx, isDisposableDemo, isSampleScopeWorkspace, getWorkspace, DISPUTE_CATEGORIES, DISPUTE_CATEGORY_LABEL, type DisputeCategory } from "../db.ts";
import { addDaysISO } from "../date-input.ts";
import { dhakaDateOf, dhakaTodayISO } from "../dates.ts";
import { loadFollowUpCase, type FollowUpCase } from "../follow-up-case.ts";
import { saveReview } from "../follow-up.ts";
import { evaluateCollectionPolicy, markContactEventOutcome } from "../intelligence-db.ts";
import { MAX_PROMISE_DAYS_AHEAD } from "../rules.ts";
import { callingGate } from "../workspace.ts";
import { billWords, MAX_SPOKEN } from "./bangla.mjs";
import { formatTaka } from "../format.ts";
import { banglaName } from "./names.mjs";
import { Dialogue, readProblem, OTHER_PROBLEM } from "./dialogue.mjs";
import { PROTECTIVE, type AiCallView, type CallOutcome, type Line, type StationState } from "./labels.ts";

const LEASE_SECONDS = 60;
const LATE_MINUTES = 15;
const DIALS_PER_DAY = 2;
const TRANSCRIPT_DAYS = 90;
const ACTIVE = ["calling", "ringing", "connected"];
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
type Row = Record<string, any>;
type Out = { status: number; error?: string; [k: string]: unknown };
const bad = (error: string, status = 400): Out => ({ status, error });

// --- Setup ------------------------------------------------------------------
const secret = () => { const s = process.env.AI_CALL_STATION_SECRET ?? ""; return s.length >= 32 ? s : null; };
const digest = (s: string) => createHash("sha256").update(s).digest();
export function stationAllowed(header: string | null): boolean {
  const s = secret();
  return s !== null && !!header && timingSafeEqual(digest(header), digest(s));
}
/** Off (and invisible) unless a station secret is set and the workspace is sample data. */
export const aiCallsOn = async (tenant: number) => tenant > 0 && secret() !== null && await isSampleScopeWorkspace(tenant);

// Pages and routes are separate modules in Next.js; globalThis is shared.
const seen = globalThis as { duemateStationSeen?: number; duemateStationWaits?: "phone" | "caller" | null };
export const stationState = (): StationState => (Date.now() - (seen.duemateStationSeen ?? 0) >= 20_000 ? "off" : seen.duemateStationWaits ?? "ready");

// --- May this bill be called? -------------------------------------------------
/** Every reason an AI call may not be placed at `at`, or null. The same check
 *  runs when staff schedule and again just before dialling. */
export async function aiCallBlock(tenant: number, c: FollowUpCase, at: Date, exceptCall = 0, cash = false): Promise<string | null> {
  const gate = await callingGate(tenant);
  if (!gate.ok) return gate.error ?? "Calls are off for this workspace.";
  const hard = c.blocks.find((b) => b.blocksCall && b.key !== "policy" && !(cash && b.key === "pending_check"));
  if (hard) return `${hard.title}. ${hard.detail}`;
  if (c.invoice.status !== "OPEN" || c.invoice.remaining <= 0) return "Nothing is owed on this bill.";
  // A cash check asks for nothing, so an open offer or promise is no obstacle.
  if (!cash && c.invoice.remaining > MAX_SPOKEN) return "The balance is too large for an AI call. Call the retailer yourself.";
  if (!cash && c.openProposal) return "A proposal on this bill is already waiting for the retailer's answer.";
  const x = (await getPool().query(`SELECT
      EXISTS(SELECT 1 FROM promises WHERE invoice_id=$1 AND status='LOCKED' AND promised_date >= $4::date) AS promised,
      EXISTS(SELECT 1 FROM ai_calls WHERE shop_id=$2 AND id<>$3 AND review='open') AS unreviewed,
      (SELECT count(*)::int FROM ai_calls WHERE shop_id=$2 AND id<>$3 AND status<>'unreachable'
         AND (dialled_at AT TIME ZONE 'Asia/Dhaka')::date = $4::date) AS dials`,
    [c.invoice.id, c.shop.id, exceptCall, dhakaDateOf(at)])).rows[0];
  if (!cash && x.promised) return "The retailer already has a confirmed commitment on this bill.";
  if (x.unreviewed) return "Review the last AI call to this retailer first. It is on Today.";
  if (x.dials >= DIALS_PER_DAY) return `This retailer was already called ${DIALS_PER_DAY} times by AI that day.`;
  const policy = await evaluateCollectionPolicy({ distributorId: tenant, shopId: c.shop.id, invoiceId: c.invoice.id,
    actor: "ai-call", channel: "phone_call", record: false, now: at });
  return policy.allowed ? null : `Contact policy: ${policy.reason.replace(/\.+$/, "")}. Try again: ${policy.reconsider.replace(/\.+$/, "")}.`;
}

// --- Cash reported and not confirmed -------------------------------------------
export interface CashEntry { id: number; amount: number; day: string; by: string }
/** Cash on this bill that somebody wrote down and the owner has not decided. */
export async function cashToCheck(tenant: number, invoiceId: number): Promise<CashEntry[]> {
  return (await getPool().query(`SELECT p.id, p.amount, p.reference, (p.created_at::timestamptz AT TIME ZONE 'Asia/Dhaka')::date::text AS day
      FROM payments p JOIN invoices i ON i.id=p.invoice_id
     WHERE i.distributor_id=$1 AND p.invoice_id=$2 AND p.source='CASH' AND NOT p.matched
       AND NOT EXISTS (SELECT 1 FROM allocation_reversals r WHERE r.payment_id=p.id) ORDER BY p.id DESC`, [tenant, invoiceId])).rows
    .map((r) => ({ id: r.id, amount: Number(r.amount), day: r.day, by: String(r.reference ?? "").replace(/^CASH · (?:recorded by |reported by (?=SR ))/, "").trim() || "staff" }));
}
const OWNER_ONLY = "Only the owner can check cash with the shop.";

// --- Staff: schedule and cancel -------------------------------------------------
/** A name the Bangla voice can read. */
const SPOKEN = /^(?:[\u0980-\u09ff .,-]|\u200c|\u200d){2,60}$/;
const cleanName = (v: unknown) => (typeof v === "string" ? v.normalize("NFC").trim().replace(/\s+/g, " ") : "");

/** Bangla is kept as typed; anything with other letters is written in Bangla. */
const spoken = (v: unknown) => { const n = cleanName(v); return SPOKEN.test(n) ? n : n.length > 60 ? "" : banglaName(n); };

/** Names used last time, or the records' own names in Bangla letters. */
export async function spokenNames(tenant: number, shopId: number, shopName: string): Promise<{ distributor: string; shop: string }> {
  const [w, last] = await Promise.all([getWorkspace(tenant), getPool().query(`SELECT
      (SELECT brief->>'distributor' FROM ai_calls WHERE distributor_id=$1 ORDER BY id DESC LIMIT 1) AS d,
      (SELECT brief->>'shop' FROM ai_calls WHERE distributor_id=$1 AND shop_id=$2 ORDER BY id DESC LIMIT 1) AS s`, [tenant, shopId])]);
  const own = (n: string) => { const b = banglaName(cleanName(n)); return SPOKEN.test(b) ? b : ""; };
  return { distributor: last.rows[0].d ?? own(w?.name ?? ""), shop: last.rows[0].s ?? own(shopName) };
}

/** With `paymentId`: ask the shop about that cash entry instead of a payment. */
export async function scheduleAiCall(tenant: number, actor: number, raw: unknown, owner = false): Promise<Out> {
  const b = (raw ?? {}) as Row;
  if (!(await aiCallsOn(tenant))) return bad("AI calls are not set up for this workspace.", 404);
  if (!Number.isInteger(b.invoiceId) || b.invoiceId <= 0 || b.invoiceId > 2147483647) return bad("Choose a bill.");
  if (typeof b.key !== "string" || !UUID.test(b.key)) return bad("Invalid request key.");
  const now = new Date(), at = b.at === null || b.at === undefined ? now : new Date(String(b.at));
  if (!Number.isFinite(at.getTime()) || at.getTime() < now.getTime() - 60_000 || at.getTime() > now.getTime() + 7 * 864e5)
    return bad("Choose a time from now up to 7 days ahead.");
  const brief: Row = { distributor: spoken(b.distributorSpoken), shop: spoken(b.shopSpoken) };
  const cash = b.paymentId !== undefined;
  if (cash && !owner) return bad(OWNER_ONLY, 403);
  if (!SPOKEN.test(brief.distributor) || !SPOKEN.test(brief.shop)) return bad("Write both names, in English or Bangla, up to 60 letters.");
  const prior = (await getPool().query("SELECT id, invoice_id FROM ai_calls WHERE distributor_id=$1 AND scheduled_by=$2 AND request_key=$3", [tenant, actor, b.key])).rows[0];
  if (prior) return prior.invoice_id === b.invoiceId ? { status: 200, id: prior.id, duplicate: true } : bad("This request was already used. Refresh.", 409);
  await sweepAiCalls();
  const c = await loadFollowUpCase(tenant, b.invoiceId, dhakaTodayISO(), await isDisposableDemo());
  if (!c) return bad("Bill not found.", 404);
  if (cash) {
    const entry = (await cashToCheck(tenant, c.invoice.id)).find((p) => p.id === b.paymentId);
    if (!entry) return bad("This cash was already confirmed or rejected.", 409);
    if (entry.amount > MAX_SPOKEN) return bad("This amount is too large for an AI call. Call the retailer yourself.", 409);
    Object.assign(brief, { kind: "cash", paymentId: entry.id, cash: entry.amount, cashDay: entry.day });
  }
  const block = await aiCallBlock(tenant, c, at, 0, cash);
  if (block) return bad(block, 409);
  const row = (await getPool().query(`INSERT INTO ai_calls(distributor_id, shop_id, invoice_id, scheduled_by, request_key, scheduled_for, brief, events)
     VALUES ($1,$2,$3,$4,$5,$6,$7,jsonb_build_array(jsonb_build_object('at',now(),'status','scheduled')))
     ON CONFLICT DO NOTHING RETURNING id`, [tenant, c.shop.id, c.invoice.id, actor, b.key, at.toISOString(), brief])).rows[0];
  if (!row) return bad("An AI call to this retailer is already scheduled or in progress.", 409);
  return { status: 201, id: row.id };
}

/** An SR may not stop, or put away, the owner's check of cash. */
const ownersOnly = async (tenant: number, id: number, owner: boolean) => !owner &&
  !!(await getPool().query("SELECT 1 FROM ai_calls WHERE id=$1 AND distributor_id=$2 AND brief->>'kind'='cash'", [id, tenant])).rowCount;

export async function cancelAiCall(tenant: number, id: number, owner = false): Promise<Out> {
  if (await ownersOnly(tenant, id, owner)) return bad(OWNER_ONLY, 403);
  const r = (await getPool().query(`UPDATE ai_calls SET
      cancel_requested = true, status = CASE WHEN status='scheduled' THEN 'cancelled' ELSE status END,
      ended_at = CASE WHEN status='scheduled' THEN now() END, status_note = CASE WHEN status='scheduled' THEN NULL ELSE status_note END,
      events = CASE WHEN status='scheduled' THEN events || jsonb_build_object('at',now(),'status','cancelled') ELSE events END
    WHERE id=$1 AND distributor_id=$2 AND status IN ('scheduled','calling','ringing','connected') RETURNING status`, [id, tenant])).rows[0];
  if (r) return { status: 200, state: r.status };
  const any = (await getPool().query("SELECT status FROM ai_calls WHERE id=$1 AND distributor_id=$2", [id, tenant])).rows[0];
  return any ? bad("This call has already ended.", 409) : bad("Call not found.", 404);
}

// --- Calling station --------------------------------------------------------------
async function setStatus(id: number, status: string, note: string | null, extra = "", args: unknown[] = []) {
  await getPool().query(`UPDATE ai_calls SET status=$2, status_note=$3, events = events || jsonb_build_object('at',now(),'status',$2::text) ${extra} WHERE id=$1`,
    [id, status, note?.slice(0, 300) ?? null, ...args]);
}
/** Close what nobody will finish, and drop old conversations. Never redials. */
export async function sweepAiCalls(): Promise<void> {
  await getPool().query(`UPDATE ai_calls SET status='cancelled', status_note='The final check did not finish, so no call was made.', ended_at=now(), lease_until=NULL,
      events = events || jsonb_build_object('at',now(),'status','cancelled')
    WHERE status='calling' AND dialled_at IS NULL AND lease_until < now()`);
  await getPool().query(`UPDATE ai_calls SET status='failed', status_note='The calling station stopped responding, so the result is unknown. Nothing was recorded.',
      ended_at=now(), review='open', events = events || jsonb_build_object('at',now(),'status','failed')
    WHERE status IN ('calling','ringing','connected') AND lease_until < now()`);
  await getPool().query(`UPDATE ai_calls SET status='cancelled', status_note=coalesce(status_note, 'The calling computer was not running or was busy with another call at that time, so no call was made.'),
      ended_at=now(), events = events || jsonb_build_object('at',now(),'status','cancelled')
    WHERE status='scheduled' AND scheduled_for < now() - make_interval(mins => $1)`, [LATE_MINUTES]);
  // "Yes, I gave it" has done its work once the owner has decided that cash.
  // Cash rejected before the shop answered is different: the two disagree.
  await getPool().query(`UPDATE ai_calls a SET review='applied', reviewed_at=now() FROM payments p
    WHERE a.review='open' AND a.outcome='payment_reported' AND a.brief->>'kind'='cash' AND p.id=(a.brief->>'paymentId')::int
      AND (p.matched OR EXISTS (SELECT 1 FROM allocation_reversals r WHERE r.payment_id=p.id AND r.created_at > a.ended_at))`);
  await getPool().query("UPDATE ai_calls SET transcript=NULL, outcome_words=NULL WHERE (transcript IS NOT NULL OR outcome_words IS NOT NULL) AND ended_at < now() - make_interval(days => $1)", [TRANSCRIPT_DAYS]);
}

/** `waits`: the station is running but could not place a call now. Then nothing
 *  is claimed, so a call is never used up on a phone that is not there. */
export async function claimAiCall(waits: "phone" | "caller" | null = null): Promise<Row | null> {
  seen.duemateStationSeen = Date.now(); seen.duemateStationWaits = waits;
  await sweepAiCalls();
  if (waits) { // the true reason, should the 15 minutes run out
    await getPool().query("UPDATE ai_calls SET status_note=$1 WHERE status='scheduled' AND scheduled_for <= now() AND status_note IS DISTINCT FROM $1",
      [waits === "phone" ? "The test phone was not connected at that time, so no call was made." : "The calling computer was not ready at that time, so no call was made."]);
    return null;
  }
  for (;;) {
    const lease = randomUUID();
    const row: Row | undefined = (await getPool().query(`UPDATE ai_calls SET status='calling', lease=$1, lease_until=now() + make_interval(secs => $2)
      WHERE id = (SELECT id FROM ai_calls WHERE status='scheduled' AND scheduled_for <= now() ORDER BY scheduled_for, id LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING *`, [lease, LEASE_SECONDS])).rows[0];
    if (!row) return null;
    const stop = (why: string) => setStatus(row.id, "cancelled", `Not dialled. ${why}`, ", ended_at=now()");
    const today = dhakaTodayISO(), now = new Date();
    const c = await loadFollowUpCase(row.distributor_id, row.invoice_id, today, await isDisposableDemo());
    const cash = row.brief.kind === "cash";
    // The entry as it is now: confirmed, rejected or changed cash is not asked about.
    const gone = cash && !(await cashToCheck(row.distributor_id, row.invoice_id)).some((p) => p.id === row.brief.paymentId && p.amount === row.brief.cash);
    const block = !c ? "The bill is gone." : !(await aiCallsOn(row.distributor_id)) ? "AI calls are off." : gone ? "This cash was already confirmed or rejected." : await aiCallBlock(row.distributor_id, c, now, row.id, cash);
    if (block || !c) { await stop(block ?? ""); continue; }
    // The recorded, locked decision: this is what counts against the weekly limit.
    const policy = await evaluateCollectionPolicy({ distributorId: row.distributor_id, shopId: row.shop_id, invoiceId: row.invoice_id, actor: `ai-call:${row.id}`, channel: "phone_call" });
    if (!policy.allowed) { await stop(`Contact policy: ${policy.reason}`); continue; }
    const brief = { ...row.brief, number: billWords(c.invoice.number), today, ...(!cash && { balance: c.invoice.remaining, latestDate: addDaysISO(today, MAX_PROMISE_DAYS_AHEAD) }) };
    await setStatus(row.id, "calling", null, ", brief=$4, balance_version=$5, contact_event_id=$6, dialled_at=now()", [brief, c.invoice.version, policy.contactEventId]);
    const { paymentId: _ours, ...told } = brief; // the calling PC has no use for our payment number
    return { id: row.id, lease, brief: told };
  }
}

/** What was heard, turn by turn. Null: not a well-formed report. */
type Turn = { silent: true } | { heard: string[] };
export function readTurns(raw: unknown): Turn[] | null {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 40) return null;
  const out: Turn[] = [];
  for (const t of raw) {
    if (t?.silent === true) { out.push({ silent: true }); continue; }
    if (!Array.isArray(t?.heard) || !t.heard.length || t.heard.length > 5 || !t.heard.every((h: unknown) => typeof h === "string" && h.length <= 300 && !h.includes("\0"))) return null;
    out.push({ heard: t.heard });
  }
  return out;
}
/** The conversation again, from what was heard. The result is DueMate's own. */
export function replay(brief: Row, turns: Turn[], over: boolean) {
  const d = new Dialogue(brief as never); d.start();
  for (const t of turns) { if (d.done) break; if ("silent" in t) d.silence(); else d.hear(t.heard); }
  if (over) d.hangup();
  const done = d.done as Row | null;
  return { lines: d.lines as Line[], outcome: (done?.outcome ?? null) as CallOutcome | null, amount: done?.amount ?? null, date: done?.date ?? null, words: done?.words ?? null, given: (done?.given ?? null) as number | null };
}

const STATION_STATUS: Record<string, string> = { Completed: "completed", "No answer": "no_answer", Busy: "busy", Declined: "declined", "Not reachable": "unreachable", Failed: "failed", Cancelled: "cancelled" };

/** Status, heartbeat and the final report, in one message. The answer says
 *  whether staff asked to hang up. Repeating a report changes nothing. */
export async function reportAiCall(raw: unknown): Promise<Out> {
  seen.duemateStationSeen = Date.now();
  const b = (raw ?? {}) as Row;
  if (!Number.isInteger(b.id) || typeof b.lease !== "string" || !UUID.test(b.lease)) return bad("Unknown call.");
  const turns = readTurns(b.turns), end = b.end === undefined ? null : STATION_STATUS[String(b.end)];
  if (!turns || end === undefined || (b.status !== undefined && !["ringing", "connected"].includes(b.status))) return bad("Malformed report.");
  const row: Row | undefined = (await getPool().query("SELECT * FROM ai_calls WHERE id=$1 AND lease=$2", [b.id, b.lease])).rows[0];
  if (!row) return bad("Unknown call.", 404);
  const live = ACTIVE.includes(row.status);
  // After the lease ran out the call is 'failed' and closed; a late report may
  // still add what the retailer asked for, never a second result.
  const lost = row.status === "failed" && row.lease_until !== null;
  if (!live && !lost) return { status: 200, cancel: true, duplicate: true };
  const talked = turns.length > 0 || b.status === "connected" || row.connected_at !== null;
  if (end && ["no_answer", "busy", "declined", "unreachable"].includes(end) && talked) return bad("A call that was answered cannot end that way.");
  if (end === "completed" && !talked) return bad("A completed call must have been answered.");
  const r = replay(row.brief, turns, end === "completed");
  if (r.outcome && (PROTECTIVE as readonly string[]).includes(r.outcome) && !row.protected_at) await protect(row, r);

  if (!end) {
    if (live) await getPool().query(`UPDATE ai_calls SET lease_until=now() + make_interval(secs => $2),
        status = CASE WHEN $3::text IS NULL OR status='connected' THEN status ELSE $3 END,
        events = CASE WHEN $3::text IS NULL OR status='connected' OR status=$3 THEN events ELSE events || jsonb_build_object('at',now(),'status',$3::text) END,
        connected_at = CASE WHEN $3='connected' THEN coalesce(connected_at, now()) ELSE connected_at END,
        transcript = CASE WHEN $4 THEN $5::jsonb ELSE transcript END
      WHERE id=$1 AND status IN ('calling','ringing','connected')`, [row.id, LEASE_SECONDS, b.status ?? null, turns.length > 0, JSON.stringify(r.lines)]);
    return { status: 200, cancel: row.cancel_requested || !live };
  }
  // A proposal or a claim counts only when the call ended properly.
  const keep = end === "completed" || (r.outcome !== null && (PROTECTIVE as readonly string[]).includes(r.outcome));
  const o = keep ? r : { ...r, outcome: null, amount: null, date: null, words: null };
  const wrote = await withTx(async (c) => {
    const cur = (await c.query("SELECT status, review, lease_until FROM ai_calls WHERE id=$1 FOR UPDATE", [row.id])).rows[0];
    if (!ACTIVE.includes(cur.status) && !(cur.status === "failed" && cur.review === "open" && cur.lease_until !== null)) return false;
    await c.query(`UPDATE ai_calls SET status=$2, status_note=$3, ended_at=now(), lease_until=NULL,
        connected_at = CASE WHEN $4 THEN coalesce(connected_at, now()) ELSE connected_at END, transcript=$5,
        outcome=coalesce(outcome,$6), outcome_amount=CASE WHEN outcome IS NULL THEN $7::int ELSE outcome_amount END,
        outcome_date=CASE WHEN outcome IS NULL THEN $8::date ELSE outcome_date END, outcome_words=coalesce(outcome_words,$9),
        brief=CASE WHEN $10::int IS NULL THEN brief ELSE brief || jsonb_build_object('said',$10::int) END,
        review=CASE WHEN $2='cancelled' AND $6::text IS NULL AND (cancel_requested OR NOT $4) THEN NULL ELSE 'open' END,
        events = events || jsonb_build_object('at',now(),'status',$2::text) WHERE id=$1`,
      [row.id, end, typeof b.note === "string" ? b.note.slice(0, 300) : null, talked, talked ? JSON.stringify(r.lines) : null, o.outcome, o.amount, o.date, o.words?.slice(0, 300) ?? null, keep ? r.given : null]);
    return true;
  });
  // A phone nobody picked up does not use up the retailer's weekly limit.
  if (wrote && !talked && row.contact_event_id) await markContactEventOutcome(Number(row.contact_event_id), "unreached");
  return { status: 200, cancel: true, duplicate: !wrote };
}

/** The dispute as it is filed: what kind, their words, and an amount they said.
 *  The amount is a note for the person who decides. It never changes the bill:
 *  "500" may be what is missing or what they think they owe. */
export function disputeNote(words: string | null, amount: number | null): { category: DisputeCategory; detail: string } {
  const said = amount ? ` Amount they mentioned: ${formatTaka(amount)}.` : "";
  return { category: readProblem(words) as DisputeCategory, detail: `AI call: “${(words ?? "").slice(0, 285 - said.length)}”${said}` };
}

const gave = (said: number | null) => (said === null ? "The amount they gave was not clear" : said === 0 ? "The shop says it gave nothing" : `The shop says it gave ${formatTaka(said)}`);
/** The same for cash: both amounts, so nobody has to look for the other one. */
export function cashNote(words: string | null, cash: number, said: number | null): { category: DisputeCategory; detail: string } {
  const both = `AI call: ${gave(said)}. We wrote down ${formatTaka(cash)}.`;
  return { category: "MISSING_PAYMENT", detail: `${both} “${(words ?? "").slice(0, 290 - both.length)}”` };
}
/** A cash check that brought up something else (damaged goods) is that problem. */
const noteFor = (row: Row, words: string | null, amount: number | null, said: number | null) =>
  row.brief.kind === "cash" && (said !== null || !OTHER_PROBLEM.includes(String(readProblem(words))))
    ? cashNote(words, row.brief.cash, said) : disputeNote(words, amount);

/** Stop, dispute or "a person, please": applied at once, through saveReview,
 *  exactly once (review_key). If it cannot be applied the card on Today says
 *  so and staff do it. */
async function protect(row: Row, r: ReturnType<typeof replay>) {
  const version = (await getPool().query("SELECT balance_version FROM invoices WHERE id=$1", [row.invoice_id])).rows[0]?.balance_version;
  const result = r.outcome === "contact_declined" ? "stop" : r.outcome === "human_requested" ? "help" : "dispute";
  const note = noteFor(row, r.words, r.amount, r.given);
  const saved: Out = await saveReview(row.distributor_id, row.scheduled_by, { invoiceId: row.invoice_id, version, key: row.review_key, result, channel: "phone",
    identity: result === "dispute" ? "verified" : "not_verified", ...note, note: `AI call ${row.id}` },
  { who: `ai-call:${row.id}`, at: await justBefore(row), onSaved: async (c: PoolClient) => {
    await c.query("UPDATE ai_calls SET protected_at=now(), outcome=$2, outcome_words=$3, outcome_amount=$4, brief=CASE WHEN $5::int IS NULL THEN brief ELSE brief || jsonb_build_object('said',$5::int) END WHERE id=$1 AND protected_at IS NULL", [row.id, r.outcome, r.words?.slice(0, 300) ?? null, r.amount, r.given]);
  } }).catch((e) => ({ status: 500, error: (e as Error).message }));
  if (saved.status >= 300) console.error("ai-call: could not apply a retailer's request", row.id, saved.error);
}

/** The moment before this call was counted, so it is not counted against itself. */
async function justBefore(row: Row): Promise<Date> {
  const e = row.contact_event_id && (await getPool().query("SELECT created_at FROM contact_events WHERE id=$1", [row.contact_event_id])).rows[0];
  return new Date(+new Date(e?.created_at ?? row.dialled_at ?? Date.now()) - 1);
}

// --- Staff: review -----------------------------------------------------------------
export async function reviewAiCall(tenant: number, actor: number, id: number, raw: unknown, owner = false): Promise<Out> {
  const b = (raw ?? {}) as Row;
  if (!["apply", "dismiss"].includes(b.decision)) return bad("Choose what to do.");
  const row: Row | undefined = (await getPool().query("SELECT *, outcome_date::text AS outcome_day FROM ai_calls WHERE id=$1 AND distributor_id=$2", [id, tenant])).rows[0];
  if (!row) return bad("Call not found.", 404);
  const cash = row.brief.kind === "cash";
  if (cash && !owner) return bad(OWNER_ONLY, 403);
  if (row.review !== "open") return row.review === null ? bad("There is nothing to review on this call.", 409) : { status: 200, duplicate: true, state: row.review };
  const close = (state: string) => `UPDATE ai_calls SET review='${state}', reviewed_by=$2, reviewed_at=now() WHERE id=$1 AND review='open'`;
  const protective = (PROTECTIVE as readonly string[]).includes(row.outcome);
  // A request that could not be applied may not be waved away.
  if (b.decision === "dismiss" && protective && !row.protected_at) return bad("This is the retailer's own request. Record it instead of dismissing it.", 409);
  if (b.decision === "dismiss" || row.protected_at) {
    const state = row.protected_at ? "applied" : "dismissed";
    await getPool().query(close(state), [id, actor]);
    return { status: 200, state };
  }
  // A cash check changes nothing by itself: the owner confirms or rejects the
  // cash on Payments. So "Got it" is all there is, unless the shop asked for
  // something that still has to be saved.
  if (cash && !protective && row.outcome !== "wrong_person") {
    await getPool().query(close("applied"), [id, actor]);
    return { status: 200, state: "applied" };
  }
  // Their dispute or request could not be applied during the call. If the bill
  // is no longer open, collection has already stopped and the card may close.
  let version = row.balance_version;
  if (row.outcome === "dispute" || row.outcome === "human_requested") {
    const inv = (await getPool().query("SELECT status, balance_version FROM invoices WHERE id=$1", [row.invoice_id])).rows[0];
    if (inv.status !== "OPEN") { await getPool().query(close("dismissed"), [id, actor]); return { status: 200, state: "dismissed" }; }
    version = inv.balance_version;
  }
  const base = { invoiceId: row.invoice_id, version, key: row.review_key, channel: "phone", note: `AI call ${id}` };
  const o = row.outcome as CallOutcome | null;
  const body = o === "proposal" ? { ...base, result: "accepted", identity: "verified", amount: row.outcome_amount, proposedDate: row.outcome_day }
    : o === "payment_reported" ? { ...base, result: "payment_reported", identity: "verified", amount: row.outcome_amount ?? b.amount }
    : o === "dispute" ? { ...base, result: "dispute", identity: "verified", ...noteFor(row, row.outcome_words, row.outcome_amount, row.brief.said ?? null), ...(DISPUTE_CATEGORIES.includes(b.category) ? { category: b.category } : {}) }
    : o === "contact_declined" ? { ...base, result: "stop", identity: "not_verified" }
    : o === "human_requested" ? { ...base, result: "help", identity: "not_verified" }
    : o === "wrong_person" ? { ...base, result: "identity_failed", identity: "wrong_party" }
    : o === "callback_requested" ? { ...base, result: "callback", identity: "not_verified", date: b.date }
    : { ...base, result: "missed", identity: "not_verified", date: b.date };
  const saved: Out = await saveReview(tenant, actor, body, { who: `staff:${actor} via ai-call:${id}`, at: await justBefore(row),
    onSaved: async (c) => { if (!(await c.query(close("applied"), [id, actor])).rowCount) throw new Error("already reviewed"); } })
    .catch((e) => { if ((e as Error).message === "already reviewed") return { status: 200, duplicate: true } as Out; throw e; });
  return saved.status < 300 ? { status: 200, state: "applied", proposalId: saved.proposalId ?? null } : bad(String(saved.error), saved.status);
}

// --- Reading -----------------------------------------------------------------------
const VIEW = `SELECT a.id, a.invoice_id, a.shop_id, s.name AS shop, i.number, a.scheduled_for, a.status, a.status_note, a.events, a.transcript, a.outcome,
   a.outcome_amount, a.outcome_date::text AS outcome_day, a.outcome_words, a.protected_at, a.review, a.dialled_at, a.connected_at, a.ended_at, a.cancel_requested, a.brief,
   i.balance_version <> a.balance_version AS changed, i.status='OPEN' AS bill_open,
   (SELECT CASE WHEN p.matched THEN 'confirmed' WHEN EXISTS (SELECT 1 FROM allocation_reversals r WHERE r.payment_id=p.id) THEN 'rejected' END FROM payments p WHERE p.id=(a.brief->>'paymentId')::int) AS decided
  FROM ai_calls a JOIN shops s ON s.id=a.shop_id JOIN invoices i ON i.id=a.invoice_id WHERE a.distributor_id=$1`;
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const view = (r: Row): AiCallView => ({ id: r.id, invoiceId: r.invoice_id, shopId: r.shop_id, shop: r.shop, number: r.number, scheduledFor: iso(r.scheduled_for)!,
  status: r.status, note: r.status_note, events: r.events, lines: r.transcript ?? [], outcome: r.outcome, amount: r.outcome_amount, date: r.outcome_day, words: r.outcome_words, problem: r.outcome === "dispute" && r.outcome_words ? DISPUTE_CATEGORY_LABEL[noteFor(r, r.outcome_words, null, r.brief.said ?? null).category] : null,
  cash: r.brief.kind === "cash" ? Number(r.brief.cash) : null, said: r.brief.said ?? null, cashWrong: r.brief.kind === "cash" && r.outcome === "dispute" && noteFor(r, r.outcome_words, null, r.brief.said ?? null).category === "MISSING_PAYMENT", decided: r.decided ?? null, billOpen: r.bill_open,
  applied: !!r.protected_at, review: r.review, answered: !!r.connected_at, cancelling: r.cancel_requested, changed: r.changed === true,
  seconds: r.connected_at && r.ended_at ? Math.round((+new Date(r.ended_at) - +new Date(r.connected_at)) / 1000) : null });

export async function aiCallsForInvoice(tenant: number, invoiceId: number): Promise<AiCallView[]> {
  await sweepAiCalls();
  return (await getPool().query(`${VIEW} AND a.invoice_id=$2 ORDER BY a.id DESC LIMIT 5`, [tenant, invoiceId])).rows.map(view);
}
/** For Today: results waiting for a person, calls in progress, and planned
 *  calls that did not take place in the last three days and were not planned again. */
export async function aiCallsForToday(tenant: number): Promise<AiCallView[]> {
  await sweepAiCalls();
  return (await getPool().query(`${VIEW} AND (a.review='open' OR a.status IN ('scheduled','calling','ringing','connected')
      OR (a.status='cancelled' AND NOT a.cancel_requested AND a.connected_at IS NULL AND i.status='OPEN'
          AND a.ended_at > now() - interval '3 days'
          AND NOT EXISTS (SELECT 1 FROM ai_calls l WHERE l.shop_id=a.shop_id AND l.id>a.id)))
    ORDER BY (a.review='open') DESC NULLS LAST, a.scheduled_for, a.id LIMIT 30`, [tenant])).rows.map(view);
}
