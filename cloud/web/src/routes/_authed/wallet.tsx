import { useQuery } from "@connectrpc/connect-query";
import { createFileRoute } from "@tanstack/react-router";

import { RedeemForm } from "@/components/wallet/redeem-form";
import { TransactionHistory } from "@/components/wallet/transaction-history";
import { Card } from "@/components/ui/card";
import { getMyWallet } from "@/gen/zerx/v1/billing-BillingService_connectquery";
import { useI18n } from "@/lib/i18n";
import { formatCents } from "@/lib/money";

export const Route = createFileRoute("/_authed/wallet")({ component: WalletPage });

function WalletBalanceCard() {
  const { t } = useI18n();
  const { data, isPending } = useQuery(getMyWallet);

  return (
    <Card className="flex flex-row flex-wrap items-center gap-8 p-6">
      <div>
        <p className="text-sm text-muted-foreground">{t("wallet.balance")}</p>
        <p
          className={`text-3xl font-semibold tracking-tight ${
            data && data.balanceCents < 0n ? "text-destructive" : ""
          }`}
        >
          {isPending ? "—" : formatCents(data?.balanceCents ?? 0n)}
        </p>
      </div>
      <div>
        <p className="text-sm text-muted-foreground">{t("wallet.price")}</p>
        <p className="text-3xl font-semibold tracking-tight">
          {isPending ? "—" : formatCents(data?.questionPriceCents ?? 0n)}
        </p>
      </div>
    </Card>
  );
}

function WalletPage() {
  const { t } = useI18n();

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t("wallet.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("wallet.subtitle")}</p>
      </div>

      <WalletBalanceCard />
      <RedeemForm />
      <TransactionHistory />
    </div>
  );
}
