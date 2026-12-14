import { cardCls, Kicker, TopBar } from "../ui";
import { dashboardSession } from "../tenant";
import { onboardingProgress } from "@/lib/intelligence-db";
import { intelligenceStrings } from "@/lib/intelligence-i18n";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Guided onboarding (§12): workspace -> shops/import -> review ->
// opening balances -> staff/routes -> first retailer link -> first
// confirmed payment. Progress is derived from real records only;
// sample data is labelled and never counts.
export default async function OnboardingPage() {
  const t = intelligenceStrings("en");
  const { distributorId } = await dashboardSession();
  const { steps, warnings, doneCount } = await onboardingProgress(distributorId);
  return (
    <>
      <TopBar section="getting started" />
      <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
        <section className={cardCls} aria-label={t.onboardingTitle}>
          <Kicker>{t.onboardingTitle} · {doneCount} of {steps.length} {t.stepDone.toLowerCase()}</Kicker>
          <h2 className="mt-2 font-vault text-[1.15rem] font-semibold">{t.onboardingTitle}</h2>
          <p className="mt-1 max-w-3xl text-sm text-vault-muted">{t.onboardingIntro}</p>

          {warnings.length > 0 && (
            <div className="mt-4 rounded-xl border border-amber-300/30 px-4 py-3" role="note" aria-label={t.warningsTitle}>
              <h3 className="text-sm font-semibold text-amber-200">{t.warningsTitle}</h3>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-vault-ink/85">
                {warnings.map((w) => <li key={w}>{w}</li>)}
              </ul>
            </div>
          )}

          <ol className="mt-5 space-y-2">
            {steps.map((step, i) => (
              <li key={step.key}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[rgba(169,178,204,0.18)] px-4 py-3">
                <div className="min-w-0 text-sm">
                  <span aria-hidden className={step.done ? "text-emerald-300" : "text-vault-gold"}>
                    {step.done ? "✓ " : `${i + 1}. `}
                  </span>
                  <b className={step.done ? "text-white/60" : ""}>{step.label}</b>
                  <span className="ml-2 rounded-full border border-[rgba(169,178,204,0.28)] px-2 py-[2px] text-[0.65rem] font-semibold">
                    {step.done ? t.stepDone : t.stepTodo}
                  </span>
                  <span className="block text-xs leading-relaxed text-vault-muted">{step.hint}</span>
                  <span className="block text-xs leading-relaxed text-vault-muted">{step.evidence}</span>
                </div>
                {!step.done && (
                  <a href={step.href}
                    aria-label={`${step.label} — do it now`}
                    className="inline-flex min-h-11 shrink-0 items-center rounded-[10px] bg-vault-gold px-4 py-2 text-[0.85rem] font-bold text-[#241a02] transition-colors hover:bg-vault-goldsoft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold focus-visible:ring-offset-2 focus-visible:ring-offset-black">
                    Do it →
                  </a>
                )}
              </li>
            ))}
          </ol>
          {doneCount === steps.length && (
            <p className="mt-4 text-sm text-emerald-300" role="status">
              Every step is backed by a real record. The queue, ledger and close-out now carry the work.
            </p>
          )}
        </section>
      </div>
    </>
  );
}
