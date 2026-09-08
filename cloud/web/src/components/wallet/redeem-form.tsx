import { ConnectError } from "@connectrpc/connect";
import { createConnectQueryKey, useMutation } from "@connectrpc/connect-query";
import { useQueryClient } from "@tanstack/react-query";
import { TicketIcon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  getMyWallet,
  listMyTransactions,
  redeemCode,
} from "@/gen/zerx/v1/billing-BillingService_connectquery";
import { useI18n } from "@/lib/i18n";
import { formatCents } from "@/lib/money";

// RedeemForm is shared between the admin console's /_authed/wallet and the
// self-serve /app/wallet pages.
export function RedeemForm() {
  const { t } = useI18n();
  const [code, setCode] = useState("");
  const mutation = useMutation(redeemCode);
  const queryClient = useQueryClient();

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: createConnectQueryKey({ schema: getMyWallet, cardinality: "finite" }),
      }),
      queryClient.invalidateQueries({
        queryKey: createConnectQueryKey({ schema: listMyTransactions, cardinality: "finite" }),
      }),
    ]);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;
    try {
      const res = await mutation.mutateAsync({ code: code.trim() });
      toast.success(t("wallet.redeemed", { amount: formatCents(res.amountCents) }));
      setCode("");
      await invalidate();
    } catch (err) {
      toast.error(err instanceof ConnectError ? err.message : t("register.failed"));
    }
  };

  return (
    <Card className="p-6">
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => void handleSubmit(e)}>
        <div className="flex flex-1 flex-col gap-2">
          <label htmlFor="redeem-code" className="text-sm font-medium">
            {t("wallet.redeem")}
          </label>
          <Input
            id="redeem-code"
            placeholder={t("wallet.redeemPlaceholder")}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className="max-w-xs"
          />
        </div>
        <Button type="submit" disabled={mutation.isPending || !code.trim()}>
          <TicketIcon className="size-4" />
          {t("wallet.redeem")}
        </Button>
      </form>
    </Card>
  );
}
