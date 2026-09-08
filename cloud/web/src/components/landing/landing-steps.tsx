import { MousePointerClickIcon, PuzzleIcon, ScanTextIcon } from "lucide-react";

import { useI18n } from "@/lib/i18n";

const steps = [
  { icon: PuzzleIcon, titleKey: "landing.steps.step1Title", descKey: "landing.steps.step1Desc" },
  { icon: MousePointerClickIcon, titleKey: "landing.steps.step2Title", descKey: "landing.steps.step2Desc" },
  { icon: ScanTextIcon, titleKey: "landing.steps.step3Title", descKey: "landing.steps.step3Desc" },
] as const;

// LandingSteps walks a visitor through the three-step loop: install + sign
// in, pick an exam room, click sync on a quiz page.
export function LandingSteps() {
  const { t } = useI18n();

  return (
    <section id="how-it-works" className="mx-auto w-full max-w-6xl px-4 py-20 md:px-6">
      <div className="mx-auto max-w-2xl text-center">
        <h2 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
          {t("landing.steps.title")}
        </h2>
        <p className="mt-3 text-muted-foreground">{t("landing.steps.subtitle")}</p>
      </div>

      <div className="mt-14 grid gap-8 sm:grid-cols-3">
        {steps.map((step, index) => (
          <div key={step.titleKey} className="relative flex flex-col items-start gap-3">
            <div className="flex items-center gap-3">
              <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <step.icon className="size-5" />
              </div>
              <span className="text-sm font-semibold text-muted-foreground">
                {String(index + 1).padStart(2, "0")}
              </span>
            </div>
            <h3 className="text-lg font-semibold text-foreground">{t(step.titleKey)}</h3>
            <p className="text-sm leading-relaxed text-muted-foreground">{t(step.descKey)}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
