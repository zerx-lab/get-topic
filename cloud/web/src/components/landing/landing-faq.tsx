import { ChevronDownIcon } from "lucide-react";

import { useI18n } from "@/lib/i18n";

const faqKeys = ["ownership", "pricing", "recharge", "live", "browsers"] as const;

// LandingFaq answers the questions a prospective user is most likely to ask
// before signing up: data privacy, billing, top-ups, live answering, and
// browser support. Native <details>/<summary> keeps it accessible and
// dependency-free.
export function LandingFaq() {
  const { t } = useI18n();

  return (
    <section id="faq" className="mx-auto w-full max-w-3xl px-4 py-20 md:px-6">
      <div className="mx-auto max-w-2xl text-center">
        <h2 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
          {t("landing.faq.title")}
        </h2>
      </div>

      <div className="mt-10 divide-y divide-border rounded-xl border border-border bg-card">
        {faqKeys.map((key) => (
          <details key={key} className="group p-5 open:pb-5 [&_summary::-webkit-details-marker]:hidden">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-sm font-medium text-foreground">
              {t(`landing.faq.items.${key}.q`)}
              <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
            </summary>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              {t(`landing.faq.items.${key}.a`)}
            </p>
          </details>
        ))}
      </div>
    </section>
  );
}
