import { useQuery } from "@connectrpc/connect-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  createColumnHelper,
  flexRender,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { type FormEvent, useMemo, useState } from "react";

import { Pagination } from "@/components/pagination";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import type { BalanceTransaction } from "@/gen/zerx/v1/billing_pb";
import {
  getBillingOverview,
  listTransactions,
} from "@/gen/zerx/v1/billing-BillingService_connectquery";
import { useI18n } from "@/lib/i18n";
import { formatCents } from "@/lib/money";

export const Route = createFileRoute("/_authed/wallet")({ component: BillingPage });

const PAGE_SIZE = 10;
const KINDS = ["analysis", "redeem", "adjust", "payment"] as const;

const features = tableFeatures({});
const columnHelper = createColumnHelper<typeof features, BalanceTransaction>();

function toStartRFC3339(date: string) {
  if (!date) return "";
  return new Date(date + "T00:00:00").toISOString();
}

function toEndRFC3339(date: string) {
  if (!date) return "";
  return new Date(date + "T23:59:59").toISOString();
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "positive" | "negative" }) {
  const color =
    tone === "negative" ? "text-destructive" : tone === "positive" ? "text-emerald-600" : "";
  return (
    <div>
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className={`text-2xl font-semibold tracking-tight ${color}`}>{value}</p>
    </div>
  );
}

function OverviewCard() {
  const { t } = useI18n();
  const { data } = useQuery(getBillingOverview);
  const show = (v: bigint | undefined) => (data ? formatCents(v ?? 0n) : "—");

  return (
    <Card className="grid grid-cols-2 gap-6 p-6 md:grid-cols-3 xl:grid-cols-6">
      <Stat
        label={t("billing.totalBalance")}
        value={show(data?.totalBalanceCents)}
        tone={data && data.totalBalanceCents < 0n ? "negative" : undefined}
      />
      <Stat label={t("billing.todayAnalysis")} value={show(data?.todayAnalysisCents)} />
      <Stat label={t("billing.analysisTotal")} value={show(data?.analysisCents)} />
      <Stat label={t("billing.redeemTotal")} value={show(data?.redeemCents)} />
      <Stat
        label={t("billing.adjustTotal")}
        value={show(data?.adjustCents)}
        tone={data && data.adjustCents < 0n ? "negative" : undefined}
      />
      <Stat label={t("billing.price")} value={show(data?.questionPriceCents)} />
    </Card>
  );
}

function BillingPage() {
  const { t } = useI18n();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [keywordInput, setKeywordInput] = useState("");
  const [keyword, setKeyword] = useState("");
  const [kind, setKind] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");

  const { data, isPending } = useQuery(listTransactions, {
    page: { page, pageSize },
    userId: 0n,
    kind,
    keyword,
    startAt: toStartRFC3339(startDate),
    endAt: toEndRFC3339(endDate),
  });
  const transactions = data?.transactions ?? [];
  const total = data ? Number(data.total) : 0;

  const columns = useMemo(
    () => columnHelper.columns([
      columnHelper.accessor("createdAt", {
        header: t("common.created"),
        cell: (info) => new Date(info.getValue()).toLocaleString(),
      }),
      columnHelper.accessor("userEmail", {
        header: t("billing.user"),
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
      columnHelper.accessor("operatorEmail", {
        header: t("billing.operator"),
        cell: (info) => info.getValue() || "—",
      }),
      columnHelper.accessor("note", {
        header: t("wallet.note"),
        cell: (info) => info.getValue() || "—",
      }),
    ]),
    [t],
  );

  const table = useTable({ features, data: transactions, columns });

  const applySearch = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setKeyword(keywordInput.trim());
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t("billing.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("billing.subtitle")}</p>
      </div>

      <OverviewCard />

      {/* Filters */}
      <div className="flex shrink-0 flex-wrap gap-2 rounded-lg border bg-card p-3">
        <form className="flex items-center gap-2" onSubmit={applySearch}>
          <Input
            placeholder={t("billing.searchPlaceholder")}
            value={keywordInput}
            onChange={(e) => setKeywordInput(e.target.value)}
            className="max-w-xs"
          />
          <Button type="submit" variant="secondary" size="sm">
            {t("common.search")}
          </Button>
        </form>
        <Select
          value={kind || "all"}
          onValueChange={(v) => { setKind(v === "all" ? "" : v); setPage(1); }}
        >
          <SelectTrigger className="w-36">
            <SelectValue placeholder={t("billing.allKinds")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("billing.allKinds")}</SelectItem>
            {KINDS.map((k) => (
              <SelectItem key={k} value={k}>{t(`wallet.kind.${k}`)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex items-center gap-1">
          <Label className="whitespace-nowrap text-sm text-muted-foreground">{t("billing.filterStartDate")}</Label>
          <Input
            type="date"
            value={startDate}
            onChange={(e) => { setStartDate(e.target.value); setPage(1); }}
            className="w-36"
          />
        </div>
        <div className="flex items-center gap-1">
          <Label className="whitespace-nowrap text-sm text-muted-foreground">{t("billing.filterEndDate")}</Label>
          <Input
            type="date"
            value={endDate}
            onChange={(e) => { setEndDate(e.target.value); setPage(1); }}
            className="w-36"
          />
        </div>
      </div>

      <Card className="flex min-h-0 flex-1 flex-col gap-0 overflow-hidden py-0">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-b bg-card px-4 py-3">
          <h2 className="text-sm font-medium">{t("billing.ledger")}</h2>
          <div className="flex flex-wrap gap-x-6 text-sm text-muted-foreground">
            <span>{t("billing.rangeCount", { count: total })}</span>
            <span>
              {t("billing.rangeIncome")}{" "}
              <span className="font-medium text-emerald-600">{data ? formatCents(data.incomeCents) : "—"}</span>
            </span>
            <span>
              {t("billing.rangeExpense")}{" "}
              <span className="font-medium text-destructive">{data ? formatCents(data.expenseCents) : "—"}</span>
            </span>
          </div>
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
