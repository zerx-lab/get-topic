import { useQuery } from "@connectrpc/connect-query";
import { Link } from "@tanstack/react-router";
import { CheckIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { getSiteSettings } from "@/gen/zerx/v1/site-SiteSettingsService_connectquery";
import { useI18n } from "@/lib/i18n";
import { formatCents } from "@/lib/money";

const pointKeys = [
  "landing.pricing.points.noCharge",
  "landing.pricing.points.thresholdStart",
  "landing.pricing.points.freeSignup",
  "landing.pricing.points.redeem",
] as const;

// LandingPricing shows the single pay-per-question rate pulled live from
// public site settings (billing.question_price_cents, default ¥0.10/question).
export function LandingPricing() {
  const { t } = useI18n();
  const siteQuery = useQuery(getSiteSettings, {});
  const priceCents = siteQuery.data?.questionPriceCents ?? 10n;

  return (
    <section id="pricing" className="mx-auto w-full max-w-6xl px-4 py-20 md:px-6">
      <div className="mx-auto max-w-2xl text-center">
        <h2 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
          {t("landing.pricing.title")}
        </h2>
        <p className="mt-3 text-muted-foreground">{t("landing.pricing.subtitle")}</p>
      </div>

      <Card className="mx-auto mt-12 max-w-lg items-center gap-6 border-primary/20 bg-gradient-to-b from-primary/5 to-card p-8 text-center">
        <div className="flex items-baseline justify-center gap-1.5">
          <span className="text-5xl font-bold tracking-tight text-foreground">
            {formatCents(priceCents)}
          </span>
          <span className="text-lg text-muted-foreground">{t("landing.pricing.unit")}</span>
        </div>

        <ul className="w-full space-y-3 text-left">
          {pointKeys.map((key) => (
            <li key={key} className="flex items-start gap-2.5 text-sm text-muted-foreground">
              <CheckIcon className="mt-0.5 size-4 shrink-0 text-chart-2" />
              <span>{t(key)}</span>
            </li>
          ))}
        </ul>

        <Button size="lg" className="w-full" asChild>
          <Link to="/register">{t("landing.pricing.cta")}</Link>
        </Button>
      </Card>
    </section>
  );
}
