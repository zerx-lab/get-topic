import { ConnectError } from "@connectrpc/connect";
import { createConnectQueryKey, useMutation, useQuery } from "@connectrpc/connect-query";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  createColumnHelper,
  flexRender,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { SearchIcon, Trash2Icon } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import { toast } from "sonner";

import { Can } from "@/components/can";
import { Pagination } from "@/components/pagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { PaymentOrder } from "@/gen/zerx/v1/payment_pb";
import {
  cleanupPaymentOrders,
  listPaymentOrders,
} from "@/gen/zerx/v1/payment-PaymentService_connectquery";
import { useI18n } from "@/lib/i18n";
import { formatCents } from "@/lib/money";

export const Route = createFileRoute("/_authed/payment-orders")({ component: PaymentOrdersPage });

const PAGE_SIZE = 10;
const ALL_STATUS = "_all";
const STATUS_KINDS = ["pending", "paid"] as const;

function CleanupOrdersDialog() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const mutation = useMutation(cleanupPaymentOrders);

  const handleCleanup = async () => {
    try {
      const res = await mutation.mutateAsync({});
      toast.success(t("paymentOrders.cleanupToast", { count: Number(res.deletedCount) }));
      await queryClient.invalidateQueries({
        queryKey: createConnectQueryKey({ schema: listPaymentOrders, cardinality: "finite" }),
      });
      setOpen(false);
    } catch (err) {
      toast.error(err instanceof ConnectError ? err.message : t("register.failed"));
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1.5">
          <Trash2Icon className="size-4" />
          {t("paymentOrders.cleanup")}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("paymentOrders.cleanupConfirmTitle")}</DialogTitle>
          <DialogDescription>{t("paymentOrders.cleanupConfirmDesc")}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            {t("common.cancel")}
          </Button>
          <Button variant="destructive" disabled={mutation.isPending} onClick={() => void handleCleanup()}>
            {t("common.delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
const features = tableFeatures({});
const columnHelper = createColumnHelper<typeof features, PaymentOrder>();

function PaymentOrdersPage() {
  const { t } = useI18n();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [keywordInput, setKeywordInput] = useState("");
  const [keyword, setKeyword] = useState("");
  const [status, setStatus] = useState("");

  const { data, isPending } = useQuery(listPaymentOrders, {
    page: { page, pageSize },
    keyword,
    status,
  });

  const orders = data?.orders ?? [];
  const total = data ? Number(data.total) : 0;

  const columns = useMemo(
    () =>
      columnHelper.columns([
        columnHelper.accessor("bizOrderNo", {
          header: t("paymentOrders.bizOrderNo"),
          cell: (info) => <span className="font-mono text-xs">{info.getValue()}</span>,
        }),
        columnHelper.accessor("outTradeNo", {
          header: t("paymentOrders.outTradeNo"),
          cell: (info) => <span className="font-mono text-xs">{info.getValue() || "—"}</span>,
        }),
        columnHelper.accessor("userEmail", {
          header: t("paymentOrders.user"),
          cell: (info) => {
            const row = info.row.original;
            return (
              <div className="flex flex-col">
                <span>{row.userName || row.userEmail || `#${row.userId}`}</span>
                {row.userName && row.userEmail && (
                  <span className="text-xs text-muted-foreground">{row.userEmail}</span>
                )}
              </div>
            );
          },
        }),
        columnHelper.accessor("planName", {
          header: t("paymentOrders.plan"),
          cell: (info) => {
            const row = info.row.original;
            return row.planId !== 0n ? row.planName : t("paymentOrders.topup");
          },
        }),
        columnHelper.accessor("amountCents", {
          header: t("paymentOrders.price"),
          cell: (info) => formatCents(info.getValue()),
        }),
        columnHelper.accessor("creditCents", {
          header: t("paymentOrders.credit"),
          cell: (info) => formatCents(info.getValue()),
        }),
        columnHelper.display({
          id: "status",
          header: t("common.status"),
          cell: (info) => {
            const s = info.row.original.status;
            return (
              <Badge variant={s === "paid" ? "default" : "secondary"}>
                {t(`paymentOrders.status.${s}`)}
              </Badge>
            );
          },
        }),
        columnHelper.accessor("paidAt", {
          header: t("paymentOrders.paidAt"),
          cell: (info) => (info.getValue() ? new Date(info.getValue()).toLocaleString() : "—"),
        }),
        columnHelper.accessor("createdAt", {
          header: t("common.created"),
          cell: (info) => new Date(info.getValue()).toLocaleString(),
        }),
      ]),
    [t],
  );

  const table = useTable({ features, data: orders, columns });

  const applyFilters = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setKeyword(keywordInput.trim());
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t("paymentOrders.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("paymentOrders.subtitle")}</p>
      </div>

      <Card className="flex min-h-0 flex-1 flex-col gap-0 overflow-hidden py-0">
        <div className="flex flex-wrap items-center gap-2 border-b bg-card px-4 py-3">
          <form className="flex items-center gap-2" onSubmit={applyFilters}>
            <div className="relative w-full max-w-xs">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder={t("paymentOrders.searchPlaceholder")}
                value={keywordInput}
                onChange={(e) => setKeywordInput(e.target.value)}
                className="pl-8"
              />
            </div>
            <Button type="submit" variant="secondary">
              {t("common.search")}
            </Button>
          </form>

          <Select
            value={status === "" ? ALL_STATUS : status}
            onValueChange={(v) => {
              setStatus(v === ALL_STATUS ? "" : v);
              setPage(1);
            }}
          >
            <SelectTrigger className="w-40">
              <SelectValue placeholder={t("paymentOrders.allStatuses")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_STATUS}>{t("paymentOrders.allStatuses")}</SelectItem>
              {STATUS_KINDS.map((kind) => (
                <SelectItem key={kind} value={kind}>
                  {t(`paymentOrders.status.${kind}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Can code="paymentOrder:cleanup">
            <div className="ml-auto">
              <CleanupOrdersDialog />
            </div>
          </Can>
        </div>

        <Table>
          <TableHeader>{table.getHeaderGroups().map((headerGroup) => (
            <TableRow key={headerGroup.id}>
              {headerGroup.headers.map((header) => (
                <TableHead key={header.id}>
                  {header.isPlaceholder
                    ? null
                    : flexRender(header.column.columnDef.header, header.getContext())}
                </TableHead>
              ))}
            </TableRow>
          ))}</TableHeader>
          <TableBody>
            {isPending ? (
              <TableRow>
                <TableCell colSpan={columns.length} className="h-24 text-center text-muted-foreground">
                  {t("common.loading")}
                </TableCell>
              </TableRow>
            ) : table.getRowModel().rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={columns.length} className="h-24 text-center text-muted-foreground">
                  {t("common.noData")}
                </TableCell>
              </TableRow>
            ) : (
              table.getRowModel().rows.map((row) => (
                <TableRow key={row.id}>
                  {row.getAllCells().map((cell) => (
                    <TableCell key={cell.id}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>

        <Pagination
          className="border-t bg-card px-4 py-3"
          page={page}
          pageSize={pageSize}
          total={total}
          onChange={(p, ps) => {
            setPage(p);
            setPageSize(ps);
          }}
        />
      </Card>
    </div>
  );
}
