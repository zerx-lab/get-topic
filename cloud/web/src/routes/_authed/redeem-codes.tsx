import { ConnectError } from "@connectrpc/connect";
import { createConnectQueryKey, useMutation, useQuery } from "@connectrpc/connect-query";
import { type AnyFieldApi, useForm } from "@tanstack/react-form";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  createColumnHelper,
  flexRender,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { CopyIcon, PlusIcon, SearchIcon } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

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
import type { RedeemCode } from "@/gen/zerx/v1/billing_pb";
import {
  createRedeemCodes,
  listRedeemCodes,
} from "@/gen/zerx/v1/billing-BillingService_connectquery";
import { copyText } from "@/lib/clipboard";
import { firstErrorMessage } from "@/lib/form";
import { useI18n } from "@/lib/i18n";

const PAGE_SIZE = 10;
const ALL_STATUS = "_all";
const STATUS_KINDS = ["unused", "redeemed", "expired"] as const;

export const Route = createFileRoute("/_authed/redeem-codes")({ component: RedeemCodesPage });

function useInvalidateRedeemCodes() {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({
      queryKey: createConnectQueryKey({ schema: listRedeemCodes, cardinality: "finite" }),
    });
}

// codeStatus derives the display status from the fields the server returns;
// ListRedeemCodes's own `status` filter uses the same rule server-side.
function codeStatus(code: RedeemCode): (typeof STATUS_KINDS)[number] {
  if (code.redeemedBy !== 0n) return "redeemed";
  if (code.expiresAt && new Date(code.expiresAt).getTime() <= Date.now()) return "expired";
  return "unused";
}

const features = tableFeatures({});
const columnHelper = createColumnHelper<typeof features, RedeemCode>();

function CreateRedeemCodesDialog({ onGenerated }: { onGenerated: (codes: RedeemCode[]) => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const invalidate = useInvalidateRedeemCodes();
  const mutation = useMutation(createRedeemCodes);

  const form = useForm({
    defaultValues: { count: "10", amount: "", batch: "", expiresAt: "" },
    validators: {
      onChange: z.object({
        count: z.string().refine((v) => {
          const n = Number(v);
          return Number.isInteger(n) && n >= 1 && n <= 500;
        }, t("validation.countRange")),
        amount: z.string().refine((v) => Number.isFinite(Number(v)) && Number(v) > 0, t("validation.amountPositive")),
        batch: z.string().max(100, t("validation.batchMax")),
        expiresAt: z.string(),
      }),
    },
    onSubmit: async ({ value }) => {
      try {
        const res = await mutation.mutateAsync({
          count: parseInt(value.count, 10),
          amountCents: BigInt(Math.round(Number(value.amount) * 100)),
          batch: value.batch,
          expiresAt: value.expiresAt ? new Date(value.expiresAt).toISOString() : "",
        });
        await invalidate();
        form.reset();
        setOpen(false);
        onGenerated(res.codes);
      } catch (err) {
        toast.error(err instanceof ConnectError ? err.message : t("register.failed"));
      }
    },
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <PlusIcon className="size-4" />
          {t("redeemCodes.create")}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("redeemCodes.create")}</DialogTitle>
          <DialogDescription>{t("redeemCodes.createDesc")}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void form.handleSubmit();
          }}
        >
          <form.Field name="count">
            {(field: AnyFieldApi) => {
              const error = firstErrorMessage(field.state.meta.errors);
              return (
                <div className="flex flex-col gap-2">
                  <Label htmlFor={field.name}>{t("redeemCodes.count")}</Label>
                  <Input
                    id={field.name}
                    type="number"
                    min={1}
                    max={500}
                    value={field.state.value as string}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                  />
                  {error && <p className="text-destructive text-sm">{error}</p>}
                </div>
              );
            }}
          </form.Field>
          <form.Field name="amount">
            {(field: AnyFieldApi) => {
              const error = firstErrorMessage(field.state.meta.errors);
              return (
                <div className="flex flex-col gap-2">
                  <Label htmlFor={field.name}>{t("redeemCodes.amount")}</Label>
                  <Input
                    id={field.name}
                    inputMode="decimal"
                    placeholder="0.00"
                    value={field.state.value as string}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                  />
                  {error && <p className="text-destructive text-sm">{error}</p>}
                </div>
              );
            }}
          </form.Field>
          <form.Field name="batch">
            {(field: AnyFieldApi) => {
              const error = firstErrorMessage(field.state.meta.errors);
              return (
                <div className="flex flex-col gap-2">
                  <Label htmlFor={field.name}>{t("redeemCodes.batch")}</Label>
                  <Input
                    id={field.name}
                    value={field.state.value as string}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                  />
                  {error && <p className="text-destructive text-sm">{error}</p>}
                </div>
              );
            }}
          </form.Field>
          <form.Field name="expiresAt">
            {(field: AnyFieldApi) => (
              <div className="flex flex-col gap-2">
                <Label htmlFor={field.name}>{t("redeemCodes.expiresAt")}</Label>
                <Input
                  id={field.name}
                  type="datetime-local"
                  value={field.state.value as string}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                />
              </div>
            )}
          </form.Field>
          <DialogFooter>
            <Button type="submit" disabled={mutation.isPending}>
              {t("common.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function GeneratedCodesDialog({
  codes,
  onOpenChange,
}: {
  codes: RedeemCode[] | null;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();

  const handleCopyAll = async () => {
    if (!codes) return;
    const ok = await copyText(codes.map((c) => c.code).join("\n"));
    if (ok) toast.success(t("redeemCodes.copiedToast"));
  };

  return (
    <Dialog open={codes != null} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("redeemCodes.generated")}</DialogTitle>
        </DialogHeader>
        <div className="max-h-80 overflow-y-auto rounded-md border bg-muted/30 p-3">
          <pre className="font-mono text-sm whitespace-pre-wrap">
            {codes?.map((c) => c.code).join("\n")}
          </pre>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => void handleCopyAll()}>
            <CopyIcon className="size-4" />
            {t("redeemCodes.copyAll")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RedeemCodesPage() {
  const { t } = useI18n();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [batchInput, setBatchInput] = useState("");
  const [batch, setBatch] = useState("");
  const [status, setStatus] = useState("");
  const [generated, setGenerated] = useState<RedeemCode[] | null>(null);

  const { data, isPending } = useQuery(listRedeemCodes, {
    page: { page, pageSize },
    batch,
    status,
  });

  const codes = data?.codes ?? [];
  const total = data ? Number(data.total) : 0;

  const columns = useMemo(
    () => columnHelper.columns([
      columnHelper.accessor("code", {
        header: t("common.code"),
        cell: (info) => (
          <span className="font-mono text-xs">
            {info.getValue().match(/.{1,4}/g)?.join("-") ?? info.getValue()}
          </span>
        ),
      }),
      columnHelper.accessor("amountCents", {
        header: t("redeemCodes.amount"),
        cell: (info) => `¥${(Number(info.getValue()) / 100).toFixed(2)}`,
      }),
      columnHelper.accessor("batch", {
        header: t("redeemCodes.batch"),
        cell: (info) => info.getValue() || "—",
      }),
      columnHelper.display({
        id: "status",
        header: t("common.status"),
        cell: (info) => {
          const kind = codeStatus(info.row.original);
          return (
            <Badge variant={kind === "unused" ? "default" : kind === "redeemed" ? "secondary" : "outline"}>
              {t(`redeemCodes.status.${kind}`)}
            </Badge>
          );
        },
      }),
      columnHelper.accessor("redeemedBy", {
        header: t("redeemCodes.redeemedBy"),
        cell: (info) => (info.getValue() === 0n ? "—" : String(info.getValue())),
      }),
      columnHelper.accessor("expiresAt", {
        header: t("redeemCodes.expiresAt"),
        cell: (info) => (info.getValue() ? new Date(info.getValue()).toLocaleString() : "—"),
      }),
      columnHelper.accessor("createdAt", {
        header: t("common.created"),
        cell: (info) => new Date(info.getValue()).toLocaleString(),
      }),
    ]),
    [t],
  );

  const table = useTable({ features, data: codes, columns });

  const applyFilters = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setBatch(batchInput.trim());
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">{t("redeemCodes.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("redeemCodes.subtitle")}</p>
        </div>
        <Can code="redeemCode:create">
          <CreateRedeemCodesDialog onGenerated={setGenerated} />
        </Can>
      </div>

      <Card className="flex min-h-0 flex-1 flex-col gap-0 overflow-hidden py-0">
        <div className="flex flex-wrap items-center gap-2 border-b bg-card px-4 py-3">
          <form className="flex items-center gap-2" onSubmit={applyFilters}>
            <div className="relative w-full max-w-xs">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder={t("redeemCodes.batchPlaceholder")}
                value={batchInput}
                onChange={(e) => setBatchInput(e.target.value)}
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
              <SelectValue placeholder={t("redeemCodes.allStatuses")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_STATUS}>{t("redeemCodes.allStatuses")}</SelectItem>
              {STATUS_KINDS.map((kind) => (
                <SelectItem key={kind} value={kind}>
                  {t(`redeemCodes.status.${kind}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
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

      <GeneratedCodesDialog codes={generated} onOpenChange={(open) => !open && setGenerated(null)} />
    </div>
  );
}
