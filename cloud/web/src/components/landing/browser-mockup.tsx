import { CircleCheckIcon, ZapIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { useI18n } from "@/lib/i18n";

/**
 * BrowserMockup — a pure CSS/Tailwind illustration of the plugin's core loop:
 * a browser window showing a quiz page, a floating "sync" button, and a
 * success toast reporting the question count and the charge. No external
 * image assets; everything is drawn with divs, borders, and gradients so it
 * scales crisply and follows the active theme.
 */
export function BrowserMockup() {
  const { t } = useI18n();

  const options = [
    t("landing.mockup.optionA"),
    t("landing.mockup.optionB"),
    t("landing.mockup.optionC"),
    t("landing.mockup.optionD"),
  ];

  return (
    <div className="relative mx-auto w-full max-w-md">
      {/* decorative glow behind the window */}
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-10 scale-90 rounded-[2rem] bg-primary/20 blur-3xl"
      />

      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-2xl shadow-primary/10">
        {/* window chrome */}
        <div className="flex items-center gap-2 border-b border-border bg-muted/60 px-4 py-3">
          <span className="size-2.5 rounded-full bg-destructive/70" />
          <span className="size-2.5 rounded-full bg-chart-4/70" />
          <span className="size-2.5 rounded-full bg-chart-2/70" />
          <div className="ml-2 flex-1 truncate rounded-md bg-background px-3 py-1 text-[11px] text-muted-foreground">
            {t("landing.mockup.windowTitle")}
          </div>
        </div>

        {/* page content */}
        <div className="space-y-4 bg-gradient-to-b from-background to-muted/40 p-5">
          <Badge variant="secondary" className="font-normal">
            {t("landing.mockup.badgeQuiz")}
          </Badge>
          <p className="text-sm leading-relaxed font-medium text-foreground">
            {t("landing.mockup.stem")}
          </p>
          <div className="space-y-2">
            {options.map((option, index) => (
              <div
                key={option}
                className="flex items-center gap-2.5 rounded-lg border border-border bg-card px-3 py-2 text-xs text-muted-foreground"
              >
                <span className="flex size-4 shrink-0 items-center justify-center rounded-full border border-border text-[10px]">
                  {String.fromCharCode(65 + index)}
                </span>
                <span className="truncate">{option}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* floating sync button, half over the window edge */}
      <div className="absolute -right-4 -bottom-5 sm:-right-6">
        <div className="flex items-center gap-2 rounded-full bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground shadow-lg shadow-primary/30">
          <ZapIcon className="size-3.5" />
          {t("landing.mockup.syncButton")}
        </div>
      </div>

      {/* floating success toast */}
      <div className="absolute -top-6 -left-4 hidden max-w-[13rem] rounded-xl border border-border bg-card p-3 shadow-xl sm:block">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-chart-2">
          <CircleCheckIcon className="size-3.5" />
          {t("landing.mockup.toastSynced")}
        </p>
        <p className="mt-1 text-[11px] text-muted-foreground">{t("landing.mockup.toastPrice")}</p>
      </div>
    </div>
  );
}
