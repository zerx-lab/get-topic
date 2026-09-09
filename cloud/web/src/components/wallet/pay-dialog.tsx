import { createConnectQueryKey, useQuery } from "@connectrpc/connect-query";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2Icon, ClockAlertIcon } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useRef } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getMyWallet, listMyTransactions } from "@/gen/zerx/v1/billing-BillingService_connectquery";
import type { PaymentOrder } from "@/gen/zerx/v1/payment_pb";
import { getPaymentOrder } from "@/gen/zerx/v1/payment-PaymentService_connectquery";
import { useI18n } from "@/lib/i18n";
import { formatCents } from "@/lib/money";

const POLL_INTERVAL_MS = 2000;
const EXPIRE_AFTER_MS = 10 * 60 * 1000;

// PayDialog is opened by PurchasePanel right after CreatePaymentOrder
// succeeds. It owns the polling loop that waits for the ops gateway's async
// payment notification (POST /api/pay/notify) to land and flip the order to
// "paid", then invalidates the wallet balance and transaction list.
export function PayDialog({
  order,
  onClose,
}: {
  order: PaymentOrder | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  // Order id whose "paid" transition was already announced (toast + invalidate).
  const notifiedRef = useRef<bigint | null>(null);

  const createdAtMs = order ? new Date(order.createdAt).getTime() : 0;
  const expired = order ? Date.now() - createdAtMs > EXPIRE_AFTER_MS : false;

  // The query key includes the order id, so a newly opened order never sees
  // the previous order's cached status.
  const pollQuery = useQuery(
    getPaymentOrder,
    { id: order?.id ?? 0n },
    {
      enabled: !!order && !expired,
      refetchInterval: (query) => (query.state.data?.status === "paid" ? false : POLL_INTERVAL_MS),
    },
  );
  const status = pollQuery.data?.status ?? order?.status ?? "pending";

  useEffect(() => {
    if (!order || status !== "paid" || notifiedRef.current === order.id) return;
    notifiedRef.current = order.id;
    toast.success(
      t("appTools.wallet.purchase.paidToast", { amount: formatCents(order.creditCents) }),
    );
    void queryClient.invalidateQueries({
      queryKey: createConnectQueryKey({ schema: getMyWallet, cardinality: "finite" }),
    });
    void queryClient.invalidateQueries({
      queryKey: createConnectQueryKey({ schema: listMyTransactions, cardinality: "finite" }),
    });
  }, [order, status, queryClient, t]);

  return (
    <Dialog
      open={!!order}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t("appTools.wallet.purchase.payTitle")}</DialogTitle>
          <DialogDescription>{t("appTools.wallet.purchase.payDesc")}</DialogDescription>
        </DialogHeader>
        {order && (
          <div className="flex flex-col items-center gap-4">
            {status === "paid" ? (
              <div className="flex flex-col items-center gap-2 py-4 text-center">
                <CheckCircle2Icon className="size-12 text-emerald-600" />
                <p className="text-sm text-muted-foreground">
                  {t("appTools.wallet.purchase.paidToast", {
                    amount: formatCents(order.creditCents),
                  })}
                </p>
              </div>
            ) : expired ? (
              <div className="flex flex-col items-center gap-2 py-4 text-center">
                <ClockAlertIcon className="size-12 text-muted-foreground" />
                <p className="text-sm text-destructive">{t("appTools.wallet.purchase.expired")}</p>
              </div>
            ) : (
              <>
                {/* The QR code is intentionally rendered as fixed black-on-white
                    (not semantic tokens): wallet-app scanners need reliable
                    contrast regardless of the active light/dark theme. */}
                <div className="rounded-lg border bg-white p-4">
                  <QRCodeSVG
                    value={order.codeUrl}
                    size={220}
                    level="H"
                    fgColor="#000000"
                    bgColor="#ffffff"
                    imageSettings={{ src: "/wechat-pay.svg", width: 48, height: 48, excavate: true }}
                  />
                </div>
                <p className="text-sm text-muted-foreground">
                  {t("appTools.wallet.purchase.scanHint")}
                </p>
              </>
            )}
            <dl className="grid w-full grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
              <dt className="text-muted-foreground">{t("appTools.wallet.purchase.orderNo")}</dt>
              <dd className="text-right font-mono">{order.bizOrderNo}</dd>
              <dt className="text-muted-foreground">{t("appTools.wallet.purchase.payAmount")}</dt>
              <dd className="text-right">{formatCents(order.amountCents)}</dd>
              <dt className="text-muted-foreground">
                {t("appTools.wallet.purchase.creditAmount")}
              </dt>
              <dd className="text-right">{formatCents(order.creditCents)}</dd>
            </dl>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("appTools.wallet.purchase.close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
