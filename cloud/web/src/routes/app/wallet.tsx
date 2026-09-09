import { useQuery } from "@connectrpc/connect-query";
import { createFileRoute } from "@tanstack/react-router";
import { WalletIcon } from "lucide-react";

import { Card } from "@/components/ui/card";
import { PurchasePanel } from "@/components/wallet/purchase-panel";
import { RedeemForm } from "@/components/wallet/redeem-form";
import { TransactionHistory } from "@/components/wallet/transaction-history";
import { getMyWallet } from "@/gen/zerx/v1/billing-BillingService_connectquery";
import { useI18n } from "@/lib/i18n";
import { formatCents } from "@/lib/money";

export const Route = createFileRoute("/app/wallet")({ component: AppWalletPage });

function BalanceBanner() {
  const { t } = useI18n();
  const { data, isPending } = useQuery(getMyWallet);

  const balance = data?.balanceCents ?? 0n;
  const price = data?.questionPriceCents ?? 0n;
  const remaining = price > 0n ? Math.max(0, Math.floor(Number(balance) / Number(price))) : 0;

  return (
    <Card className="overflow-hidden border-none bg-gradient-to-br from-primary via-primary/90 to-primary/60 p-8 text-primary-foreground shadow-lg">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <div className="flex items-center gap-2 text-sm text-primary-foreground/80">
            <WalletIcon className="size-4" />
            {t("appTools.wallet.balanceLabel")}
          </div>
          <p className="mt-2 text-5xl font-bold tracking-tight">
            {isPending ? "—" : formatCents(balance)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-6 text-sm text-primary-foreground/90">
          <div>
            <p className="text-primary-foreground/70">{t("appTools.wallet.priceLabel")}</p>
            <p className="text-lg font-semibold">{isPending ? "—" : formatCents(price)}</p>
          </div>
          <div>
            <p className="text-primary-foreground/70">{t("appTools.wallet.canAnalyzeLabel")}</p>
            <p className="text-lg font-semibold">
              {isPending ? "—" : t("appTools.wallet.canAnalyze", { count: remaining })}
            </p>
          </div>
        </div>
      </div>
    </Card>
  );
}

function AppWalletPage() {
  const { t } = useI18n();

  return (
    <div className="flex flex-col gap-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t("appTools.wallet.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("appTools.wallet.subtitle")}</p>
      </div>

      <BalanceBanner />

      <PurchasePanel />

      <div className="grid gap-6 lg:grid-cols-2">
        <RedeemForm />
        <Card className="flex flex-col gap-2 p-6">
          <h2 className="text-sm font-semibold">{t("appTools.wallet.infoTitle")}</h2>
          <ol className="list-decimal space-y-1.5 pl-4 text-sm text-muted-foreground">
            <li>{t("appTools.wallet.infoStep1")}</li>
            <li>{t("appTools.wallet.infoStep2")}</li>
            <li>{t("appTools.wallet.infoStep3")}</li>
          </ol>
        </Card>
      </div>

      <TransactionHistory />
    </div>
  );
}
