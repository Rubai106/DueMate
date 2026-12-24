"use client";
import { inputCls } from "@/lib/ui";
import SiteHeader from "../SiteHeader";
import { isValidElement, useEffect, useMemo, useRef, useState } from "react";
import { useFindMarks, FIND_CSS } from "../useFindMarks";
import { useSectionInView } from "../useSectionInView";
import { CapExample, Features, Flow, chip } from "./DocsParts";

export interface LiveState {
  version: string;
  database: string;
  groqStatus: string;
  groqUsable: boolean;
  testCount: string;
}

const S = (id: string, title: string, body: React.ReactNode, kw = "") => ({ id, title, body, kw });
const P = ({ children }: { children: React.ReactNode }) => (
  <p className="mt-2 text-[15px] leading-relaxed text-[#33403a]">{children}</p>
);
const UL = ({ items }: { items: string[] }) => (
  <ul className="mt-2 list-disc space-y-1 pl-5 text-[15px] leading-relaxed text-[#33403a]">
    {items.map((i) => <li key={i}>{i}</li>)}
  </ul>
);
const Badge = ({ t, c }: { t: string; c: string }) => (
  <span className={`inline-block whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold ${c}`}>{t}</span>
);
const LIVE = <Badge t="Live" c="border-[#136a4f]/50 bg-[#dcefe2] text-[#0f4a2c]" />;
const PART = <Badge t="Partial" c="border-[#7a5500]/50 bg-[#f3e5c3] text-[#5c3f00]" />;
const PLAN = <Badge t="Planned" c="border-[#56625b]/40 bg-[#eef1ef] text-[#33403a]" />;

// v0.28.0: the newest three entries open; the long history one tap away.
function Changelog({ items }: { items: string[] }) {
  const row = (i: string) => { const [v, ...rest] = i.split(" — "); return <li key={i}>{rest.length ? <><b className="text-ink">{v}</b> — {rest.join(" — ")}</> : i}</li>; };
  const list = "mt-3 space-y-3 text-[15px] leading-relaxed text-[#33403a]";
  return (
    <>
      <ul className={list}>{items.slice(0, 3).map(row)}</ul>
      <details className="mt-4">
        <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-semibold text-accent">Earlier releases ({items.length - 3})</summary>
        <ul className={list}>{items.slice(3).map(row)}</ul>
      </details>
    </>
  );
}

// Three ways in: the idea, how it is built, and what is true today.
const TABS = [
  { id: "overview", label: "Overview", ids: ["solution", "ai-call", "problem", "limitations", "traction", "why-now", "tour", "market", "business", "competition", "advantage", "gtm", "team", "vision"] },
  { id: "built", label: "How it is built", ids: ["dataflow", "architecture", "stack", "api", "data", "ai", "security", "performance"] },
  { id: "status", label: "Status and releases", ids: ["features", "roadmap", "analytics", "changelog"] },
];
/** Every word a section shows, so the search reads the whole text. */
function textOf(n: unknown): string {
  if (typeof n === "string" || typeof n === "number") return String(n);
  if (Array.isArray(n)) return n.map(textOf).join(" ");
  if (isValidElement(n)) return Object.values(n.props as Record<string, unknown>).map(textOf).join(" ");
  if (n && typeof n === "object") return Object.values(n).map(textOf).join(" ");
  return "";
}

export default function DocsClient({ live }: { live: LiveState }) {
  const [q, setQ] = useState("");
  const sections = useMemo(() => [
    S("ai-call", "Watch an AI call", <><P>The owner plans a call, the AI speaks Bangla, asks how much the shop can pay and when, and reads the answer back. The owner approves it, and the shop confirms on its own link. No money moves at any step.</P>
      <figure className="mt-4"><video controls playsInline preload="none" poster="/media/ai-call.jpg" width={1280} height={760} aria-label="Recording of one AI call in DueMate, 86 seconds, in Bangla" className="h-auto w-full rounded-xl border border-hairline"><source src="/media/ai-call.webm" type="video/webm" />Your browser cannot play this video. <a href="/media/ai-call.webm">Download it</a>.</video>
        <figcaption className="mt-2 text-sm text-muted">A recording, 86 seconds, with sound. The shop is invented, the phone is simulated and both voices are computers. The words appear on the screen as they are heard.</figcaption></figure>
      <P>Today the AI rings only a registered test phone. Calling real shops would need a licensed phone provider and each shop&apos;s own permission for AI calls.</P></>, "video recording phone call demonstration"),
    S("problem", "Problem", <><P>Small FMCG distributors in Bangladesh sell to retailers on <b>baki</b> (khata credit). Dues live in paper notebooks and memory. Collection is pressure-based: the retailer who is chased hardest pays first, disputes poison relationships, and a promise extracted under pressure is a promise broken.</P><UL items={["No shared, trusted record of what is owed, promised, or disputed.", "Retailers over-promise to end the conversation, then default.", "Late delivery by the distributor still counts against the retailer.", "Cash collection has no verifiable receipt trail."]} /></>, "baki khata dues"),
    S("solution", "Solution — Promise Lock", <><P>DueMate turns pressure into a <b>kept promise</b>. The retailer sets a weekly payment cap; the system refuses promises above it and locks promises inside it, with a verifiable receipt. Staff propose terms; the retailer answers on their own link, or staff record the answer in person with the retailer present (staff-attested — DueMate cannot verify who typed the amount).</P><P><b>Worked example:</b> ৳30,000 already promised of a ৳50,000 cap → a ৳25,000 promise is <b>refused</b> → ৳20,000 is <b>locked</b> with receipt. Disputes pause collection (Dispute-First). Late delivery moves the promise date fairly (Two-Way Promises). Staff record cash; only the owner confirms payment. Never a credit score.</P><CapExample /></>, "cap refused locked receipt"),
    S("why-now", "Why now", <P>Retailers already carry smartphones and WhatsApp; distributors already feel working-capital pain from slow baki recovery. Bangla voice AI is now good enough for staff practice conversations — while deterministic rules, not model discretion, decide every lock. No app install is needed: the retailer opens a private 24-hour Bangla link.</P>),
    S("tour", "Product tour", <><P>Live product: <a className="font-semibold text-[#136a4f]" href="/">duemate-5gbr.onrender.com</a> — register a workspace, add a shop and invoice, send a retailer their private link, and record a first promise. Free-tier hosting sleeps after ~15 minutes idle; first load can take about a minute.</P><UL items={["Owner / staff dashboard: Today, Follow-up (who to contact, one page per bill), Retailers, Money (payments, ageing, close-out), Agreements, Settings — six destinations by role.", "Retailer: no account, private Bangla link, dispute + promise + receipt. Staff copy the link and paste it into WhatsApp or SMS themselves; DueMate sends nothing on its own.", "Platform admin: workspaces, plans, approvals, /docs visibility control."]} /></>),
    S("market", "Market opportunity", <P>Every distributor–retailer pair trading on baki is the market: FMCG distribution is built on retailer credit, and the khata is still the system of record. We state no invented market size — sizing from distributor interviews is part of the evidence-closure plan, not a claim today.</P>),
    S("business", "Business model", <><P>Subscription per distributor workspace, with plan limits enforced in code (trial: 30 days, 20 shops, 100 invoices, 20 AI provider requests per Dhaka month). New workspaces are approval-gated; AI practice and payment links stay locked until approved. The Bangla AI conversation is practice-only (staff training in the browser) — it does not negotiate with real retailers and never creates a commitment on real records.</P><P>Cash recording is how payments are settled today. bKash is sandbox-only — a merchant account needs NID/TIN/bank onboarding we have not done, and we do not pretend otherwise.</P></>, "pricing subscription trial"),
    S("traction", "Traction — honest status", <><P><b>No pilot, no paying customers, no interviews yet.</b> What exists is a working, tested product and a written evidence-closure plan (discovery/WTP interviews, permissioned pilot, native Bangla review, external security assessment, NRB collaborator). Instruments are ready; results are not claimed.</P><UL items={[`Release v${live.version}; ${live.testCount} automated tests.`, "20 concurrent authenticated users profiled locally: 480 reads + 20 writes, 0 errors (local evidence, not a live capacity claim).", "Congress finalist — FinSphere, SME Capital Engine, team SCREWERS."]} /></>, "pilot users revenue"),
    S("competition", "Competition", <P>Paper khata, spreadsheets, generic accounting/ERP, and collection-pressure tools. Accounting records dues; none of them lock a promise inside a retailer-set cap, pause on dispute, or move dates when delivery is late. That promise layer is DueMate.</P>),
    S("advantage", "Unique advantage", <UL items={["Promise Lock: cap enforced in deterministic code — nothing, AI included, can lock above it.", "Dispute-First: a disputed bill stops every payment ask until a human resolves it.", "Two-Way Promises: distributor lateness moves the retailer's date, visibly and fairly.", "PromiseProof receipts: verifiable without an account.", "Bangla retailer link (draft unreviewed); staff dashboard primarily English."]} />),
    S("gtm", "Go-to-market", <P>Start with one distributor pilot (permissioned, measured promise-keep rate), then distributor associations and SR/DSR networks. Retailers need no onboarding — the link is the product. NRB angle: diaspora-backed SME finance partners as channel, once a collaborator is real — not before.</P>),
    S("team", "Team — SCREWERS", (
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {[{ n: "Samin Yeasar Rubai", r: "Product & engineering — BRAC University CSE", i: "SR" },
          { n: "Simanta Das", r: "Video, portal & presentation", i: "SD" }].map((m) => (
          <div key={m.n} className="flex items-center gap-3 rounded-xl border border-[#e1e7e3] bg-[#ffffff] p-4">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#0d3b2d] font-bold text-[#f4f6f5]">{m.i}</span>
            <span><b className="block text-ink">{m.n}</b><span className="text-sm text-muted">{m.r}</span></span>
          </div>
        ))}
      </div>
    ), "rubai simanta screwers"),
    S("vision", "Vision", <P>A trade-credit system where a small retailer's word is bankable because it is kept — measured by promises kept, not pressure applied. DueMate becomes the promise layer between every distributor and retailer trading on baki.</P>),
    S("features", "Feature matrix", (
      <Features rows={([
          ["Promise Lock (cap refusal + lock + receipt)", LIVE], ["Dispute-First pause + human resolution (review-and-confirm dispute opening; human-review cases can be closed by staff)", LIVE],
          ["One contact window for calls, visits and bill links (default 09:00–20:00 Bangladesh time; owner-set in Settings → Contact rules)", LIVE],
          ["Retailer opt-out enforced everywhere — follow-up, visits and bill links disabled with the reason, refused server-side; a phone correction never erases a real opt-out", LIVE],
          ["Two-Way Promises (late-delivery date shift)", LIVE], ["Retailer Bangla link (24h, single-shop, signed)", LIVE],
          [`Bangla AI practice conversation in browser — training only, never a real retailer commitment (Groq Whisper + gpt-oss-120b + gTTS); Groq status right now: ${live.groqStatus}`, live.groqUsable ? PART : PLAN],
          ["Cash recording, owner-only confirmation, idempotent retries", LIVE],
          ["Today, Follow-up, Retailers, Money (payments, ageing, close-out), Agreements, routes", LIVE],
          ["Partner API + webhooks with retry backlog", LIVE],
          ["Plans, trial limits, approval gate, platform admin", LIVE],
          ["This /docs module with admin visibility + schedule", LIVE],
          ["bKash payment links (sandbox only, sample workspace; pending attempts shown on the retailer page and never counted as paid)", PART], ["Real phone call (PSTN / WhatsApp calling)", PLAN],
          ["Gateway-phone calling proof of concept", PLAN], ["Native Bangla review of all retailer copy", PLAN],
        ] as [string, React.ReactNode][]).map(([text, badge]) => ({ text, badge, state: badge === LIVE ? "Live" as const : badge === PART ? "Partial" as const : "Planned" as const }))} />
    ), "status live planned"),
    S("architecture", "Architecture", <><Flow title="UI → API → services → database" stages={[
      { name: "Web UI", sub: "Next.js / React", text: "The staff dashboard, and the retailer's own page on a private link." },
      { name: "API routes", sub: "auth + CSRF", text: "Every change needs a session and a CSRF token. Retailer links are signed, for one shop, and expire." },
      { name: "Domain services", sub: "promise rules", text: "Limits, disputes, consent and payments are decided here, by plain code with regression tests." },
      { name: "PostgreSQL", sub: "Neon", text: "Records are kept apart for each distributor. Migrations run on boot." },
    ]} /><P>One Next.js application (TypeScript) on Render; PostgreSQL on Neon; migrations run on boot. Financial rules live in deterministic domain code with regression tests — the AI layer proposes words, never amounts.</P></>, "diagram stack"),
    S("dataflow", "Data flow", <><Flow title="Retailer input → rules → answer → receipt → owner" stages={[
      { name: "Retailer link", sub: "Bangla", text: "Private, for one shop, 24 hours. No account and no app." },
      { name: "Guardrails", sub: "cap/dispute/consent", text: "A promise above the weekly limit is refused. A disputed bill stops every payment ask." },
      { name: "Retailer confirms", sub: "typed / tapped", text: "Only the retailer's own answer locks a promise: on their link, or in person with staff recording it." },
      { name: "Lock / clarify", sub: "receipt", text: "The promise is stored with a receipt anyone can check. A promise is not a payment." },
      { name: "Owner view", sub: "Today", text: "Staff record cash; only the owner confirms it. The balance falls only then." },
    ]} /><P>Every staff-started contact — call, visit or bill link — passes consent, opt-out, dispute and contact-window gates (default 09:00–20:00 Bangladesh time) before any payment ask. A conversation the retailer starts can still be recorded. A promise locks only on the retailer's answer on their own link, or a staff-attested in-person answer with the retailer present, matching the stated terms.</P></>),
    S("stack", "Technology stack", <UL items={["Frontend/backend: Next.js 15, React 19, TypeScript, Tailwind.", "Database: PostgreSQL (Neon), node-pg-migrate, migrations through 0040.", "AI (practice conversation and khata photos, off unless configured): Groq whisper-large-v3 (speech), openai/gpt-oss-120b, qwen/qwen3.8-27b (khata photos), gTTS (voice-out, text fallback).", "Infra: Render (free tier, Singapore) + Neon; GitHub Actions CI (lint, typecheck, migrations applied twice, full suite, build, browser journeys (109 checks), cash-review, browser-interactions)."]} />),
    S("api", "API documentation", <><P>Staff/owner APIs are session-authenticated with CSRF double-submit; platform APIs require the platform-admin flag. Retailer access is a signed, single-shop, expiring link — no account, no password.</P><UL items={["GET /api/health — liveness + provider configured/reachable.", "GET /api/health/ready — version, database, pending migrations.",          "Partner API (read-only invoices) + signed webhooks with retry/backlog visibility.",
          "Contact rules: POST /api/workspace/contact-rules (owner) sets the one contact window; POST /api/workspace/groq-test (owner) re-tests Groq and records the outcome, so Settings, Practice and this page show the same AI status.",
          "Disputes: POST /api/retailer/dispute requires an explicit review-and-confirm (category, whole/part, explanation, confirmed) — an accidental tap opens nothing. Human-review cases close via POST /api/escalations/resolve.", "Platform: workspaces, plans, rate cards, docs-settings (this page's toggle)."]} /></>, "endpoints auth"),
    S("data", "Data layer & privacy", <P>Workspace data is tenant-isolated by distributor. Retailer audio is sent to Groq (US) for transcription — we never claim all retailer data stays on our servers. When staff press "Read with AI", the whole khata photo goes to Groq as it is, with the names, amounts and phone numbers on it. In conversations, identifiers are scrubbed from AI payloads; a partial shop name in speech may slip the scrubber, and that residual is documented. No credit score is computed, ever.</P>),
    S("ai", "AI layer — practice only", <P>The AI conversation is a staff training tool in the browser, not a live negotiator: on real records it cannot create a commitment, withdraw consent, open a dispute or pause collection (the server refuses), and it places no phone call. Inside practice, Whisper transcribes Bangla; gpt-oss-120b replies inside a system prompt encoding cap, dispute and consent rules; deterministic code parses amounts/dates/stop-phrases (fuzzy for known Whisper garbles) and alone decides locks. Tested: cap refusal, lock after repeat-back, dispute pause, stop detection. Weak spot, stated plainly: ASR garbles some Bangla words, so garbled terms are clarified, never guessed. Human-microphone accuracy is still unproven. Provider failures are classified (authentication, rate limit, provider error, timeout, network) and shown as such — a rejected key reads “authentication failed” with the fix, never as success; the header chip above shows the live derived status, not merely whether a key is set.</P>, "groq whisper llm"),
    S("roadmap", "Roadmap", <UL items={["Short: distributor pilot + interviews, native Bangla review, video/portal consistency for Congress final.", "Mid: bKash merchant payments, WhatsApp invite, uptime ping monitor.", "Long: gateway/WhatsApp calling, NRB channel partners, paid-tier scaling."]} />),
    S("performance", "Performance & scalability", <P>Measured locally: 20 distinct authenticated users, 480 reads + 20 writes, 0 errors, read p95 about 1.1–1.25s on shared CPU. Hot-path indexes (migration 0028). Honest limits: free Render instance sleeps, single instance, no live-tier load claim; large tenants load whole tables per page — a known limitation with an upgrade path.</P>, "load test"),
    S("security", "Security", <UL items={["Scrypt password hashes, hashed session tokens, CSRF on mutations, security headers/CSP.", "Tenant isolation on every staff read; retailer links signed, scoped, expiring, single-use where required.", "Consent gates: never contact opted-out / disputed / settled / active-promise bills; follow-up contact is staff-led (your own dialler) inside the one contact window (default 09:00–20:00 Bangladesh time, owner-set) and frequency rules, enforced on the server for calls, visits and bill links alike. Correcting a phone number ends permission for the new number but never erases a retailer's real opt-out. DueMate places no automated calls.", "Secrets live in host env / secure vault, never in repo or chat."]} />),
    S("analytics", "Analytics & KPIs", <P>KPIs are defined, not yet populated by real usage: promise-keep rate, days-to-pay vs promise, dispute rate and resolution time, cap-refusal rate, AI practice cost per session (priced from operator rate cards). Sample numbers are always labelled; no results are invented.</P>, "metrics kpi"),
    S("limitations", "Known limitations", <UL items={["No automated phone call to a real shop — staff call from their own dialler, and AI calls ring only our test phone; the in-browser Bangla AI conversation is practice/training only and cannot commit a real retailer.", "bKash sandbox only; cash recording is how payments are settled today.", "Bangla retailer link (draft unreviewed); staff dashboard primarily English.", "Free-tier hosting sleeps; this is not a production SLA.", "No pilot, interviews, WTP evidence, or NRB collaborator yet."]} />),
    S("changelog", "Changelog (recent)", <Changelog items={["v0.28.0 — product readiness: every page redesigned on one frame, calendar date fields, each verified taka backs one promise, bills no longer stay stuck after a case closes, staff cannot cancel a retailer opt-out, wider CI.", "v0.27.2 — remaining live-E2E fixes: late-delivery panels update immediately (confirmed list, two-way record, close-out); dispute decision/reviewer save visibly with the real failure reason and a timeout instead of hanging; kept receipt shows the verified-payment date and wording; retailer banners clear themselves, amount confirmation persists after refresh, confirm-terms form closes once confirmed, receipt-code gap, Bangla month names, recent invoices newest first. No money-logic change; whole-bill dispute freeze stays.", "v0.27.1 — live E2E fixes: late-delivery refresh/sign/layout, retailer current commitment date, promise kept when verified payment covers it, earlier amount confirmation kept visible, Bangla banners follow language, delivery event in evidence timeline.", "v0.27.0 — UI/UX refresh: light neutral palette with white cards and teal-green accent, sentence-case labels, icons and wordmark across owner, staff and retailer-link pages. Presentation only — no workflow, permission or money-logic change. Tested first, risks fixed, retested: 1,339 tests pass, 109/109 browser journeys.", "v0.26.2 — wording/grammar: part disputes say the whole bill is paused until decided (retailer English + Bangla, shop/admin, credit-note search), disputed-when-opened vs still-owed-now, plurals fixed, Settings footer shows the version.", "v0.26.1 — live E2E fixes: failed bKash stays failed (not stuck in progress), visits show in Routes, Record cash preselects the shop bill, disputed amount frozen, lows fixed.", "v0.26.0 — full audit and redesign, merged via PR #53 and live: honest Groq errors (a rejected key says so, with the fix), opt-out enforced on every screen and route, review-and-confirm disputes, agreement receipts kept apart from dispute decisions, visible pending bKash, one contact window (default 09:00–20:00) on every contact route, reconciled allocations, invalid-phone correction, copy-link confirmation, close-out period checks, queue order matching its stated rule, one AI status; figures/chips/cards redesign. A corrected phone number no longer reads as an opt-out, and a real opt-out survives a phone correction.", "v0.25.8 — bKash trxID integrity, frozen dispute amount, complete shop record, Practice eligible-first, UI minors.", "v0.25.7 — seven medium fixes: retailer English errors, dispute credit auto-pending, human-review resolve, Practice consent, Groq retry, bKash recheck.", "v0.25.6 — third live E2E fixes: Practice stop/thamun, retailer error wording, stale UI refresh, bKash reconciliation counts, most-overdue queue, assigned count, dispute remaining, invalid-link 404.", "v0.25.5 — second live E2E fixes: bKash failure clears lock, collectible excludes human review, honest badges, Practice transcript, dispute/ROI/credit-note fixes.", "v0.25.4 — live E2E defect fixes (a completed payment is never failed on a not-yet-visible answer; owner re-check recovers it exactly once), sample wording throughout, UI audit fixes.", "v0.25.3 — bKash settlement race fixed (a completed payment is never failed on a not-yet-visible answer; owner re-check recovers it exactly once), sample wording throughout, UI audit fixes.", "v0.25.2 — bKash Pay retry returns the open checkout instead of refusing a correct amount; balance refusals translate as balance refusals in Bangla.", "v0.25.1 — bKash sandbox checkout settles in the marked sample workspace; operational workspaces refuse sandbox payments, live payments never run in the sample workspace.", "v0.25.0 — second overhaul: six destinations by role, one follow-up page per bill (brief, named blocks, Call retailer via your own dialler, eight outcomes), retailer profile as the hub, one money definition, staff-attested in-person retailer answer (typed amount to confirm or decline), honest integration states and npm run doctor.", "v0.24.0 — product overhaul: retailer-confirmed commitment lifecycle (staff propose; retailer answers on their link or staff-attested in person), two-way commitments, Call Companion (identity before disclosure, your own phone dials), dispute cases with evidence, reviewer and permanent decisions, retailer profile; 1,180 tests.", "v0.23.16 — /docs module: pitch + technical docs, live status, admin visibility/schedule.", "v0.23.15 — voice hardening: fuzzy Bangla stop/amount/weekday parsing, no lock on inferred dates; 1,135 tests.", "v0.23.14 — cash idempotency totals, webhook retry backlog, health version, precise Bangla positioning.", "v0.23.13 — honest 20-user load evidence (withdrawn claim rerun properly).", "Full history in the repo CHANGELOG."]} />),
  ], [live]);

  const [tab, setTab] = useState("overview"), main = useRef<HTMLElement>(null), [goTo, setGoTo] = useState("");
  const words = useMemo(() => new Map(sections.map((s) => [s.id, `${s.title} ${s.kw} ${textOf(s.body)}`.toLowerCase()])), [sections]);
  const find = q.trim().toLowerCase(), byId = new Map(sections.map((s) => [s.id, s]));
  const inTab = (t: (typeof TABS)[number]) => t.ids.map((id) => byId.get(id)).filter((s) => s !== undefined);
  const each = find.split(/\s+/), matches = (s: { id: string }) => { const w = words.get(s.id) ?? ""; return each.every((x) => w.includes(x)); };
  const shown = find ? TABS.flatMap(inTab).filter(matches) : inTab(TABS.find((t) => t.id === tab) ?? TABS[0]);
  const now = useSectionInView(shown.map((s) => s.id), `${tab}${find}`);
  useFindMarks(main, q);
  // #features in the address opens the tab that holds it, then the section.
  useEffect(() => {
    const read = () => { const h = location.hash.slice(1), t = TABS.find((x) => x.id === h || x.ids.includes(h)); if (!t) return; setQ(""); setTab(t.id); setGoTo(t.id === h ? "" : h); };
    read(); addEventListener("hashchange", read); return () => removeEventListener("hashchange", read);
  }, []);

  useEffect(() => { if (!goTo) return; document.getElementById(goTo)?.scrollIntoView({ behavior: "instant" }); setGoTo(""); }, [goTo, tab]);

  const links = shown.map((s) => (
    <li key={s.id}><a href={`#${s.id}`} aria-current={now === s.id ? "true" : undefined} onClick={(e) => { e.preventDefault(); document.getElementById(s.id)?.scrollIntoView(); history.replaceState(null, "", `#${s.id}`); }} className={`-ml-px block border-l-2 py-1.5 pl-4 text-sm transition-colors hover:text-accent ${now === s.id ? "border-accent font-semibold text-accent" : "border-transparent text-muted"}`}>{s.title}</a></li>
  ));

  return (
    <div className="min-h-screen bg-surface font-body text-ink">
      <SiteHeader label="Docs" width="max-w-[1160px]" links={[["/help", "Help"], ["/login", "Sign in"]]} />
      <div className="mx-auto grid max-w-[1160px] gap-x-16 px-5 pb-24 pt-10 sm:px-8 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <nav aria-label="Sections" className="hidden print:!hidden lg:sticky lg:top-6 lg:block lg:max-h-[calc(100vh-3rem)] lg:self-start lg:overflow-y-auto">
          <p className="text-sm font-semibold">Sections</p>
          <ul className="mt-2 border-l border-hairline">{links}</ul>
        </nav>
        <main ref={main} className="min-w-0 max-w-[50rem]"><style>{FIND_CSS}</style>
          <p className="text-sm font-semibold text-accent">DueMate · Live documentation</p>
          <h1 className="mt-2 text-[2.2rem] font-extrabold leading-tight tracking-[-0.03em] sm:text-[2.9rem]">Baki dues. Promises kept.</h1>
          <p className="mt-2 leading-relaxed text-muted">Pitch, technical documentation and live system status in one page.</p>
          <dl className="mt-6 grid gap-x-8 gap-y-4 border-y border-hairline py-4 text-sm sm:grid-cols-[auto_auto_minmax(0,1fr)_auto]">
            {[["Version", `v${live.version}`], ["Database", live.database], ["Groq", live.groqStatus], ["Automated tests", live.testCount]].map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-3 sm:block"><dt className="text-muted">{k}</dt><dd className="font-semibold sm:mt-0.5">{v}</dd></div>
            ))}
          </dl>
          <div className="sticky top-0 z-10 -mx-5 mt-4 bg-surface px-5 py-3 sm:mx-0 sm:px-0">
            <div role="group" aria-label="Part of the documentation" className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1 [scrollbar-width:none] sm:mx-0 sm:px-0">
              {TABS.map((t) => { const n = inTab(t).filter(matches).length; return <button key={t.id} type="button" aria-pressed={!find && tab === t.id} onClick={() => { setQ(""); setTab(t.id); history.replaceState(null, "", `#${t.id}`); main.current?.scrollIntoView(); }} className={chip(!find && tab === t.id)}>{t.label}{find ? <span className="ml-1.5 font-normal tabular-nums">{n}</span> : null}</button>; })}
            </div>
          </div>
          <label className="mt-2 block text-sm font-medium">
            Search sections
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="For example: receipt, bKash, consent" className={`${inputCls} mt-1.5 block font-normal`} />
          </label>
          <p role="status" className={find ? "mt-3 text-sm text-muted" : "sr-only"}>{shown.length === 0 ? `No section matches “${q}”.` : find ? `${shown.length} section${shown.length === 1 ? "" : "s"} of ${sections.length} match` : ""}</p>
          {shown.map((s) => (
            <section key={s.id} id={s.id} aria-labelledby={`${s.id}-h`} className="min-w-0 scroll-mt-20 border-b border-hairline py-8 last-of-type:border-b-0">
              <h2 id={`${s.id}-h`} className="text-[1.3rem] font-bold tracking-[-0.01em]">{s.title}</h2>
              {s.body}
            </section>
          ))}
          <footer className="border-t border-hairline pt-6 text-sm leading-relaxed text-muted">
            Team SCREWERS · FinSphere (SME Capital Engine) · NRB Global Innovation Congress.
            Repo: github.com/Rubai106/DueMate · <a className="font-semibold text-accent" href="/">Live product</a>
          </footer>
        </main>
      </div>
    </div>
  );
}
