import { useQuery } from "@connectrpc/connect-query";
import {
  createColumnHelper,
  flexRender,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { useMemo, useState } from "react";

import { Pagination } from "@/components/pagination";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { BalanceTransaction } from "@/gen/zerx/v1/billing_pb";
import { listMyTransactions } from "@/gen/zerx/v1/billing-BillingService_connectquery";
import { useI18n } from "@/lib/i18n";
import { formatCents } from "@/lib/money";

const PAGE_SIZE = 10;

const features = tableFeatures({});
const columnHelper = createColumnHelper<typeof features, BalanceTransaction>();

// TransactionHistory is shared between the admin console's /_authed/wallet
// and the self-serve /app/wallet pages.
export function TransactionHistory() {
  const { t } = useI18n();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);

  const { data, isPending } = useQuery(listMyTransactions, { page: { page, pageSize } });
  const transactions = data?.transactions ?? [];
  const total = data ? Number(data.total) : 0;

  const columns = useMemo(
    () => columnHelper.columns([
      columnHelper.accessor("createdAt", {
        header: t("common.created"),
        cell: (info) => new Date(info.getValue()).toLocaleString(),
      }),
      columnHelper.accessor("kind", {
        header: t("common.type"),
        cell: (info) => t(`wallet.kind.${info.getValue()}`),
      }),
      columnHelper.accessor("amountCents", {
        header: t("users.amount"),
        cell: (info) => (
          <span className={info.getValue() < 0n ? "text-destructive" : "text-emerald-600"}>
            {formatCents(info.getValue())}
          </span>
        ),
      }),
      columnHelper.accessor("balanceAfterCents", {
        header: t("common.balance"),
        cell: (info) => (
          <span className={info.getValue() < 0n ? "text-destructive" : undefined}>
            {formatCents(info.getValue())}
          </span>
        ),
      }),
      columnHelper.accessor("note", {
        header: t("wallet.note"),
        cell: (info) => info.getValue() || "—",
      }),
    ]),
    [t],
  );

  const table = useTable({ features, data: transactions, columns });

  return (
    <Card className="flex min-h-0 flex-1 flex-col gap-0 overflow-hidden py-0">
      <div className="border-b bg-card px-4 py-3">
        <h2 className="text-sm font-medium">{t("wallet.history")}</h2>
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
  );
}
