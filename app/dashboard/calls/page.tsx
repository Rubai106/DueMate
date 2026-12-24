import { callCounts, callHistory, callsPerDay, CALLS_PER_PAGE, GROUPS, readCallFilter, type CallFilter, type CallRow } from "@/lib/call-history";
import { aiCallsOn, sweepAiCalls } from "@/lib/ai-call/calls";
import { addDaysISO } from "@/lib/date-input";
import { dhakaTodayISO, formatDateBD } from "@/lib/dates";
import { formatTaka } from "@/lib/format";
import { canExport } from "@/lib/roles";
import { displayUsername, ghostBtn, inputCls } from "@/lib/ui";
import { Bars } from "../charts";
import { Chip, Disclosure, Page, PageHeader, primaryBtn, secondaryBtn } from "../kit";
import { TopBar } from "../ui";
import { dashboardSession } from "../tenant";
import { CancelCall, FollowLive } from "./CallActions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// charts.tsx is client code, so its colours cannot be read here.
const DOT = { warn: "bg-[#e0a21b]", info: "bg-[#5b86d0]", stop: "bg-[#d9604f]", muted: "bg-[#b7c3bd]" };
// Every call, meeting and visit in one list (lib/call-history.ts says what
// is counted). The bars, the results and the tabs all narrow the same list,
// and the choice is in the address.
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { timeZone: "Asia/Dhaka", hour: "numeric", minute: "2-digit", hour12: true });
const weekday = (iso: string, long = false) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: long ? "long" : "short" });
const count = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const length = (s: number) => (s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`);

/** The conversation as chat bubbles, one tap away. */
function Said({ r }: { r: CallRow }) {
  return (
    <details className="group">
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-[0.92rem] font-semibold text-vault-gold hover:text-vault-goldsoft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold [&::-webkit-details-marker]:hidden">
        What was said<span className="sr-only"> with {r.shop}</span><span aria-hidden="true" className="transition-transform group-open:rotate-90">›</span>
      </summary>
      <ol lang="bn" className="mb-1 grid gap-2 rounded-xl bg-[#f3f7f5] p-3 text-[0.95rem] leading-relaxed sm:p-4">
        {r.lines.map((l, k) => (
          <li key={k} className={`max-w-[88%] rounded-2xl px-3.5 py-2 ${l.who === "ai" ? "justify-self-start rounded-bl-sm border border-hairline bg-surface" : "justify-self-end rounded-br-sm bg-accent-deep text-white"}`}>
            <span lang="en" className={`block text-[0.8rem] font-semibold ${l.who === "ai" ? "text-vault-muted" : "text-white/80"}`}>{l.who === "ai" ? "AI" : "Shop"}</span>
            {l.silent ? <i lang="en">nothing heard</i> : l.text}
          </li>
        ))}
      </ol>
      <p className="text-[0.82rem] text-vault-muted">Written by speech recognition, so words can be wrong; erased after 90 days. No sound is kept.</p>
    </details>
  );
}

function Row({ r, today, aiOn }: { r: CallRow; today: string; aiOn: boolean }) {
  const terms = [r.amount !== null && formatTaka(r.amount), r.date && `on ${formatDateBD(r.date)}`].filter(Boolean).join(" ");
  const next = r.next ? `Next try ${r.next === today ? "today" : formatDateBD(r.next)}` : "";
  const by = r.kind === "ai" ? r.who : `${displayUsername(r.who)} · ${r.how}`;
  const note = r.lines.length && r.kind === "ai" ? "" : r.note;
  return (
    <li className="grid gap-x-5 gap-y-1.5 py-3 md:grid-cols-[4.75rem_minmax(0,1fr)_minmax(0,1.5fr)_minmax(0,11rem)] md:items-start">
      <time dateTime={r.at} className="whitespace-nowrap text-[0.9rem] tabular-nums text-vault-muted md:pt-0.5">{clock(r.at)}<span className="md:hidden"> · {by}</span></time>
      <div className="min-w-0">
        <a href={`/dashboard/shops/${r.shopId}`} className="text-[0.98rem] font-semibold [overflow-wrap:anywhere] hover:text-vault-goldsoft">{r.shop}</a>
        <span className="block text-[0.85rem] text-vault-muted">{r.invoiceId ? <a href={`/dashboard/follow-up/${r.invoiceId}`} className="font-medium text-vault-gold hover:text-vault-goldsoft">{r.number}</a> : "Whole shop"}<span className="max-md:hidden"> · {by}</span></span>
      </div>
      <div className="flex min-w-0 gap-2.5">
        <span aria-hidden="true" className={`mt-[0.45rem] h-2.5 w-2.5 shrink-0 rounded-full ${DOT[r.tone]}`} />
        <div className="min-w-0 flex-1 text-[0.95rem]">
          <p>{r.result}{terms && <> <b className="font-semibold">{r.tone === "stop" ? `(mentioned ${terms})` : terms}</b></>}</p>
          {(next || note || r.seconds !== null) && <p className="text-[0.85rem] text-vault-muted [overflow-wrap:anywhere]">{[next, r.seconds !== null && `Talked for ${length(r.seconds)}`, note].filter(Boolean).join(" · ")}</p>}
          {r.lines.length > 0 && <Said r={r} />}
        </div>
      </div>
      <div className="empty:hidden max-md:pl-5 md:justify-self-end">
        {r.kind === "ai" && aiOn && (r.planned || r.live) && r.key[0] === "a" ? <CancelCall id={r.id} shop={r.shop} live={r.live} />
          : r.review && (r.review.href ? <a href={r.review.href} className="inline-flex min-h-11 items-center md:min-h-0"><Chip tone={r.review.tone}>{r.review.text}</Chip></a> : <Chip tone={r.review.tone}>{r.review.text}</Chip>)}
      </div>
    </li>
  );
}

export default async function CallsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams, f = readCallFilter(sp);
  const { distributorId, role } = await dashboardSession();
  const today = dhakaTodayISO(), aiOn = await aiCallsOn(distributorId);
  if (aiOn) await sweepAiCalls(); // a planned call nobody placed says so here too
  const [counts, everything, perDay] = await Promise.all([callCounts(distributorId, f), callCounts(distributorId), callsPerDay(distributorId, today, f)]);
  const pages = Math.max(1, Math.ceil(counts.total / CALLS_PER_PAGE)), page = Math.min(pages, Math.max(1, Math.trunc(Number(sp.page)) || 1));
  const rows = counts.total ? await callHistory(distributorId, f, page) : [];
  const url = (patch: Partial<Record<keyof CallFilter | "page", string | undefined>>) => {
    const u = new URLSearchParams(Object.entries({ ...f, ...patch }).filter((x): x is [string, string] => !!x[1])).toString();
    return "/dashboard/calls" + (u ? "?" + u : "");
  };
  const anyAi = aiOn || everything.kinds.ai > 0;
  const tabs = ([[undefined, "All", counts.kinds.all], ["ai", "AI calls", counts.kinds.ai], ["staff", "Calls by staff", counts.kinds.staff], ["visit", "Visits", counts.kinds.visit], ["planned", "Planned", counts.kinds.planned]] as const)
    .filter(([k]) => anyAi || (k !== "ai" && k !== "planned"));
  const results = GROUPS.map((g) => ({ ...g, n: counts.results[g.key] })).filter((g) => g.n > 0 || g.key === f.result), most = Math.max(1, ...results.map((g) => g.n));
  const chosen = [f.day && { key: "day", text: weekday(f.day) }, f.result && { key: "result", text: GROUPS.find((g) => g.key === f.result)!.label }, f.q && { key: "q", text: `“${f.q}”` }].filter(Boolean) as { key: "day" | "result" | "q"; text: string }[];
  const days = [...new Set(rows.map((r) => r.day))];
  const dayName = (d: string) => (d === today ? "Today, " : d === addDaysISO(today, -1) ? "Yesterday, " : d === addDaysISO(today, 1) ? "Tomorrow, " : "") + (d.slice(0, 4) === today.slice(0, 4) ? weekday(d, true) : formatDateBD(d));

  return (
    <>
      <TopBar section="calls" hideTitle />
      <Page>
        <PageHeader title="Call history" sub="Every call and visit, and what the shop answered"
          actions={<>{canExport(role) && everything.total > 0 && <a className={secondaryBtn} href={"/api/export/calls" + url({}).slice("/dashboard/calls".length)} download>Export CSV</a>}{aiOn && <a className={primaryBtn} href="/dashboard/queue">Plan an AI call</a>}</>} />
        {rows.some((r) => r.live) && aiOn && <FollowLive />}
        {everything.total === 0 ? (
          <div className="mt-6 rounded-2xl border border-hairline px-5 py-10 text-center">
            <p className="text-[1.1rem] font-bold">No calls or visits yet</p>
            <p className="mx-auto mt-1 max-w-md text-[0.95rem] text-vault-muted">When you or an SR write down what a shop said, it is kept here.</p>
            <a href="/dashboard/queue" className={`mt-5 ${primaryBtn}`}>See who to contact</a>
          </div>
        ) : (<>
          <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <Bars title="Calls and visits, last 14 days" money={false} height={150} tone="muted" empty="No calls or visits in these 14 days."
              total={count(perDay.reduce((n, d) => n + d.ai + d.staff + d.visit, 0), "contact")} unit="contact"
              bars={perDay.map((d, k) => ({ key: d.day, label: d.day === today ? "Today" : weekday(d.day).split(" ").slice(1).join(" "), name: weekday(d.day), value: d.ai + d.staff + d.visit, mark: k === 1 || k === 5 || k === 9 || k === 13, tone: d.day === f.day ? "ok" as const : undefined,
                note: [d.ai && `${d.ai} by AI`, d.staff && `${d.staff} by staff`, d.visit && count(d.visit, "visit")].filter(Boolean).join(", "),
                href: url({ kind: f.kind === "planned" ? undefined : f.kind, day: d.day === f.day ? undefined : d.day, page: undefined }) }))} />
            <nav aria-label="Result" className="min-w-0">
              <p className="text-sm text-vault-muted">What came of them</p>
              <ul className="mt-1 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] lg:block lg:overflow-visible lg:pb-0">
                {results.map((g) => {
                  const on = f.result === g.key;
                  return (
                    <li key={g.key} className="shrink-0">
                      <a href={url({ result: on ? undefined : g.key, page: undefined })} aria-current={on ? "true" : undefined}
                        className={`grid min-h-11 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 rounded-lg px-3 text-[0.92rem] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold max-lg:border lg:min-h-11 lg:px-0 ${on ? "border-vault-gold font-semibold text-vault-gold max-lg:bg-accent-soft" : "border-hairline hover:text-vault-gold"}`}>
                        <span className="truncate">{g.label}</span><span className="font-mono font-semibold tabular-nums">{g.n}</span>
                        <span aria-hidden="true" className="col-span-2 -mt-1.5 hidden h-1.5 rounded-full bg-[#eef1ef] lg:block"><span className={`bar-x block h-full rounded-full ${DOT[g.tone]}`} style={{ width: `${g.n ? Math.max(2, (g.n / most) * 100) : 0}%` }} /></span>
                      </a>
                    </li>
                  );
                })}
              </ul>
            </nav>
          </div>

          <div className="mt-8 flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-b border-hairline">
            <nav aria-label="Kind of contact" className="-mb-px flex max-w-full gap-1 overflow-x-auto [scrollbar-width:none]">
              {tabs.map(([k, label, n]) => <a key={label} href={url({ kind: k, page: undefined, ...(k === "planned" && { day: undefined }) })} aria-current={f.kind === k ? "page" : undefined}
                className={`inline-flex min-h-12 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-[0.95rem] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-vault-gold ${f.kind === k ? "border-vault-gold font-semibold text-vault-gold" : "border-transparent font-medium text-vault-muted hover:text-vault-ink"}`}>{label}<span className="text-sm font-normal tabular-nums">{n}</span></a>)}
            </nav>
            <form role="search" action="/dashboard/calls" className="flex w-full gap-2 pb-2 sm:w-auto">
              {(["kind", "result", "day"] as const).map((k) => f[k] && <input type="hidden" key={k} name={k} value={f[k]} />)}
              <input type="search" name="q" defaultValue={f.q ?? ""} maxLength={80} aria-label="Find a shop or bill" placeholder="Shop or bill number" className={inputCls + " min-h-11 min-w-0 flex-1 sm:w-60"} />
              <button className={ghostBtn + " min-h-11"}>Search</button>
            </form>
          </div>
          {chosen.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
              <span role="status" className="mr-1 font-semibold">{count(counts.total, "result")}</span>
              {chosen.map((c) => <a key={c.key} href={url({ [c.key]: undefined, page: undefined })} aria-label={`Remove filter: ${c.text}`} className="inline-flex min-h-11 items-center gap-2 rounded-full border border-hairline px-3.5 font-medium hover:border-vault-gold">{c.text}<span aria-hidden="true" className="text-vault-muted">✕</span></a>)}
              {chosen.length > 1 && <a href="/dashboard/calls" className="inline-flex min-h-11 items-center px-2 font-semibold text-vault-gold hover:text-vault-goldsoft">Clear all</a>}
            </div>
          )}
          {rows.length === 0 ? (
            <p className="py-10 text-[0.95rem] text-vault-muted">{f.kind === "planned" && !chosen.length ? "No AI call is planned. Open a bill from Who to contact to plan one." : "Nothing matches."} <a href={f.kind === "planned" && !chosen.length ? "/dashboard/queue" : "/dashboard/calls"} className="inline-flex min-h-11 items-center font-semibold text-vault-gold">{f.kind === "planned" && !chosen.length ? "Who to contact" : "Show all"}</a></p>
          ) : days.map((d) => (
            <section key={d} aria-labelledby={`day-${d}`} className="mt-6">
              <h2 id={`day-${d}`} className="border-b border-hairline pb-2 text-[1rem] font-bold">{dayName(d)}</h2>
              <ul className="divide-y divide-hairline">{rows.filter((r) => r.day === d).map((r) => <Row key={r.key} r={r} today={today} aiOn={aiOn} />)}</ul>
            </section>
          ))}
          {pages > 1 && (
            <nav aria-label="Pages" className="mt-6 flex items-center justify-between gap-3 text-sm">
              {page > 1 ? <a className={secondaryBtn} href={url({ page: String(page - 1) })}>← Newer</a> : <span />}
              <span className="text-vault-muted">Page {page} of {pages}</span>
              {page < pages ? <a className={secondaryBtn} href={url({ page: String(page + 1) })}>Older →</a> : <span />}
            </nav>
          )}
          <Disclosure summary="What is in this list" className="mt-8 max-w-3xl">
            <p>Everything here is what was heard or written down. An offer is not a promise until the shop confirms it, and money they say they paid is not counted until the owner verifies it.</p>
            <p>A call nobody answered is listed too. Planned calls, and calls that did not happen, are not in the bars.</p>
            <p>{aiOn ? "AI calls keep what was said as text for 90 days. The result itself stays." : "AI calls are not set up for this workspace. Calls and visits by people are recorded as usual."}</p>
          </Disclosure>
        </>)}
      </Page>
    </>
  );
}
