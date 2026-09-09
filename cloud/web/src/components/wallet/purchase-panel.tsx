import { ConnectError } from "@connectrpc/connect";
import { useMutation, useQuery } from "@connectrpc/connect-query";
import { type AnyFieldApi, useForm } from "@tanstack/react-form";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PayDialog } from "@/components/wallet/pay-dialog";
import type { GetPricingResponse, PaymentOrder, Plan } from "@/gen/zerx/v1/payment_pb";
import { createPaymentOrder, getPricing } from "@/gen/zerx/v1/payment-PaymentService_connectquery";
import { firstErrorMessage } from "@/lib/form";
import { useI18n } from "@/lib/i18n";
import { formatCents } from "@/lib/money";

// Two decimal places max, matching the cent-precision the gateway accepts.
const AMOUNT_RE = /^\d+(\.\d{1,2})?$/;

function PlanCard({
  plan,
  questionPriceCents,
  disabled,
  onBuy,
}: {
  plan: Plan;
  questionPriceCents: bigint;
  disabled: boolean;
  onBuy: () => void;
}) {
  const { t } = useI18n();
  // BigInt division already floors toward zero, matching the "round down"
  // requirement for both operands non-negative.
  const questions = questionPriceCents > 0n ? Number(plan.creditCents / questionPriceCents) : null;
  const savePercent =
    plan.creditCents > 0n
      ? Math.round((1 - Number(plan.priceCents) / Number(plan.creditCents)) * 100)
      : 0;

  return (
    <Card className="gap-3 p-6">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold">{plan.name}</h3>
          {plan.description && (
            <p className="mt-1 text-sm text-muted-foreground">{plan.description}</p>
          )}
        </div>
        {savePercent > 0 && (
          <Badge variant="secondary">
            {t("appTools.wallet.purchase.planSave", { percent: savePercent })}
          </Badge>
        )}
      </div>
      <span className="text-3xl font-bold tracking-tight">{formatCents(plan.priceCents)}</span>
      <p className="text-sm text-muted-foreground">
        {t("appTools.wallet.purchase.credit")} {formatCents(plan.creditCents)}
        {questions !== null &&
          ` · ${t("appTools.wallet.purchase.planQuestions", { count: questions })}`}
      </p>
      <Button className="mt-2 w-full" disabled={disabled} onClick={onBuy}>
        {t("appTools.wallet.purchase.buy")}
      </Button>
    </Card>
  );
}

function TopupCard({
  pricing,
  disabled,
  onSubmit,
}: {
  pricing: GetPricingResponse;
  disabled: boolean;
  onSubmit: (amountCents: bigint) => Promise<void>;
}) {
  const { t } = useI18n();
  const rangeMessage = t("appTools.wallet.purchase.topupRange", {
    min: formatCents(pricing.topupMinCents),
    max: formatCents(pricing.topupMaxCents),
  });

  const form = useForm({
    defaultValues: { amount: "" },
    validators: {
      onChange: z.object({
        amount: z.string().refine((v) => {
          if (!AMOUNT_RE.test(v)) return false;
          const cents = Math.round(Number(v) * 100);
          return cents >= Number(pricing.topupMinCents) && cents <= Number(pricing.topupMaxCents);
        }, rangeMessage),
      }),
    },
    onSubmit: async ({ value }) => {
      await onSubmit(BigInt(Math.round(Number(value.amount) * 100)));
      form.reset();
    },
  });

  return (
    <Card className="gap-3 p-6">
      <h3 className="text-base font-semibold">{t("appTools.wallet.purchase.topupTitle")}</h3>
      <p className="text-sm text-muted-foreground">{t("appTools.wallet.purchase.topupDesc")}</p>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void form.handleSubmit();
        }}
      >
        <form.Field name="amount">
          {(field: AnyFieldApi) => {
            const error = firstErrorMessage(field.state.meta.errors);
            return (
              <div className="flex flex-1 flex-col gap-2">
                <Label htmlFor={field.name}>{t("appTools.wallet.purchase.topupAmountLabel")}</Label>
                <Input
                  id={field.name}
                  inputMode="decimal"
                  placeholder={t("appTools.wallet.purchase.topupPlaceholder")}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  aria-invalid={!!error}
                  className="max-w-xs"
                />
                {error && <p className="text-sm text-destructive">{error}</p>}
              </div>
            );
          }}
        </form.Field>
        <Button type="submit" disabled={disabled}>
          {t("appTools.wallet.purchase.topupSubmit")}
        </Button>
      </form>
    </Card>
  );
}

// PurchasePanel is the self-serve wallet page's online-purchase entry point:
// a grid of enabled plans plus an optional pay-as-you-go top-up form. It
// creates a PaymentOrder and hands it to PayDialog for the actual QR-code
// checkout + polling.
export function PurchasePanel() {
  const { t } = useI18n();
  const pricingQuery = useQuery(getPricing, {});
  const mutation = useMutation(createPaymentOrder);
  const [order, setOrder] = useState<PaymentOrder | null>(null);

  const data = pricingQuery.data;

  const buy = async (planId: bigint, amountCents: bigint) => {
    try {
      const res = await mutation.mutateAsync({ planId, amountCents });
      setOrder(res);
    } catch (err) {
      toast.error(err instanceof ConnectError ? err.message : t("appTools.wallet.purchase.failed"));
    }
  };

  if (pricingQuery.isPending) {
    return null;
  }

  if (!data || data.paymentEnabled === false) {
    return (
      <Card className="p-6 text-sm text-muted-foreground">
        {t("appTools.wallet.purchase.disabled")}
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold tracking-tight">{t("appTools.wallet.purchase.title")}</h2>
      {data.plans.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {data.plans.map((plan) => (
            <PlanCard
              key={String(plan.id)}
              plan={plan}
              questionPriceCents={data.questionPriceCents}
              disabled={mutation.isPending}
              onBuy={() => void buy(plan.id, 0n)}
            />
          ))}
        </div>
      )}
      {data.topupEnabled && (
        <TopupCard
          pricing={data}
          disabled={mutation.isPending}
          onSubmit={(amountCents) => buy(0n, amountCents)}
        />
      )}
      <PayDialog order={order} onClose={() => setOrder(null)} />
    </div>
  );
}
