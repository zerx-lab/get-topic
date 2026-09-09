import { useQuery } from "@connectrpc/connect-query";
import { Link } from "@tanstack/react-router";
import { CheckIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { Plan } from "@/gen/zerx/v1/payment_pb";
import { getPricing } from "@/gen/zerx/v1/payment-PaymentService_connectquery";
import { getSiteSettings } from "@/gen/zerx/v1/site-SiteSettingsService_connectquery";
import { useI18n } from "@/lib/i18n";
import { formatCents } from "@/lib/money";
import { cn } from "@/lib/utils";

const pointKeys = [
  "landing.pricing.points.noCharge",
  "landing.pricing.points.thresholdStart",
  "landing.pricing.points.freeSignup",
  "landing.pricing.points.redeem",
] as const;

// PlanTile is a read-only marketing tile: no purchase action here, the CTA
// still routes through sign-up like the rest of the landing page.
function PlanTile({ plan, questionPriceCents }: { plan: Plan; questionPriceCents: bigint }) {
  const { t } = useI18n();
  const questions = questionPriceCents > 0n ? Number(plan.creditCents / questionPriceCents) : null;
  const savePercent =
    plan.creditCents > 0n
      ? Math.round((1 - Number(plan.priceCents) / Number(plan.creditCents)) * 100)
      : 0;

  return (
    <Card className="gap-2 p-5 text-left">
      <div className="flex items-start justify-between gap-2">
        <h4 className="font-semibold text-foreground">{plan.name}</h4>
        {savePercent > 0 && (
          <Badge variant="secondary">
            {t("landing.pricing.plans.save", { percent: savePercent })}
          </Badge>
        )}
      </div>
      <p className="text-2xl font-bold text-foreground">{formatCents(plan.priceCents)}</p>
      <p className="text-sm text-muted-foreground">
        {formatCents(plan.creditCents)}
        {questions !== null && ` · ${t("landing.pricing.plans.questions", { count: questions })}`}
      </p>
    </Card>
  );
}

// LandingPricing shows the single pay-per-question rate pulled live from
// public site settings (billing.question_price_cents, default ¥0.10/question).
export function LandingPricing() {
  const { t } = useI18n();
  const siteQuery = useQuery(getSiteSettings, {});
  const priceCents = siteQuery.data?.questionPriceCents ?? 10n;
  const pricingQuery = useQuery(getPricing, {});
  const plans = pricingQuery.data?.plans ?? [];

  return (
    <section id="pricing" className="mx-auto w-full max-w-6xl px-4 py-20 md:px-6">
      <div className="mx-auto max-w-2xl text-center">
        <h2 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
          {t("landing.pricing.title")}
        </h2>
        <p className="mt-3 text-muted-foreground">{t("landing.pricing.subtitle")}</p>
      </div>

      <div
        className={cn(
          "mx-auto mt-12 grid gap-6",
          plans.length > 0 ? "max-w-5xl lg:grid-cols-[minmax(0,20rem)_1fr] lg:items-start" : "max-w-lg",
        )}
      >
        <Card className="items-center gap-6 border-primary/20 bg-gradient-to-b from-primary/5 to-card p-8 text-center">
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

        {plans.length > 0 && (
          <div className="flex flex-col gap-4">
            <h3 className="text-center text-lg font-semibold text-foreground lg:text-left">
              {t("landing.pricing.plans.title")}
            </h3>
            <div className="grid gap-4 sm:grid-cols-2">
              {plans.map((plan) => (
                <PlanTile key={String(plan.id)} plan={plan} questionPriceCents={priceCents} />
              ))}
            </div>
            <Button variant="outline" className="w-fit" asChild>
              <Link to="/register">{t("landing.pricing.plans.cta")}</Link>
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
