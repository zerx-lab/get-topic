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
import { InfoIcon, PlusIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { Can } from "@/components/can";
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
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getBillingOverview } from "@/gen/zerx/v1/billing-BillingService_connectquery";
import type { GetPricingResponse, Plan } from "@/gen/zerx/v1/payment_pb";
import {
  createPlan,
  deletePlan,
  getPricing,
  listPlans,
  updatePlan,
  updatePricing,
} from "@/gen/zerx/v1/payment-PaymentService_connectquery";
import { firstErrorMessage } from "@/lib/form";
import { useI18n, type TranslateFn } from "@/lib/i18n";
import { formatCents } from "@/lib/money";

export const Route = createFileRoute("/_authed/pricing")({ component: PricingPage });

function errMsg(err: unknown, fallback: string) {
  return err instanceof ConnectError ? err.message : fallback;
}

// centsToYuanInput/yuanInputToCents: forms edit money as a yuan string (matching
// the redeem-codes.tsx convention) while the wire format stays integer cents.
function centsToYuanInput(cents: bigint): string {
  return (Number(cents) / 100).toFixed(2);
}

function yuanInputToCents(value: string): bigint {
  return BigInt(Math.round(Number(value) * 100));
}

function useInvalidatePricing() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({
        queryKey: createConnectQueryKey({ schema: getPricing, cardinality: "finite" }),
      }),
      queryClient.invalidateQueries({
        queryKey: createConnectQueryKey({ schema: listPlans, cardinality: "finite" }),
      }),
      queryClient.invalidateQueries({
        queryKey: createConnectQueryKey({ schema: getBillingOverview, cardinality: "finite" }),
      }),
    ]);
}

function pricingSchema(t: TranslateFn) {
  return z
    .object({
      questionPrice: z
        .string()
        .refine((v) => Number.isFinite(Number(v)) && Number(v) >= 0, t("validation.amountInvalid")),
      topupEnabled: z.boolean(),
      topupMin: z
        .string()
        .refine((v) => Number.isFinite(Number(v)) && Number(v) > 0, t("validation.amountPositive")),
      topupMax: z
        .string()
        .refine((v) => Number.isFinite(Number(v)) && Number(v) > 0, t("validation.amountPositive")),
    })
    .refine((v) => Number(v.topupMax) >= Number(v.topupMin), {
      message: t("pricing.topupRangeInvalid"),
      path: ["topupMax"],
    });
}

function PricingSettingsForm({ pricing }: { pricing: GetPricingResponse }) {
  const { t } = useI18n();
  const invalidate = useInvalidatePricing();
  const mutation = useMutation(updatePricing);

  const form = useForm({
    defaultValues: {
      questionPrice: centsToYuanInput(pricing.questionPriceCents),
      topupEnabled: pricing.topupEnabled,
      topupMin: centsToYuanInput(pricing.topupMinCents),
      topupMax: centsToYuanInput(pricing.topupMaxCents),
    },
    validators: { onChange: pricingSchema(t) },
    onSubmit: async ({ value }) => {
      try {
        await mutation.mutateAsync({
          questionPriceCents: yuanInputToCents(value.questionPrice),
          topupEnabled: value.topupEnabled,
          topupMinCents: yuanInputToCents(value.topupMin),
          topupMaxCents: yuanInputToCents(value.topupMax),
        });
        toast.success(t("pricing.savedToast"));
        await invalidate();
      } catch (err) {
        toast.error(errMsg(err, t("register.failed")));
      }
    },
  });

  return (
    <Card className="max-w-2xl p-6">
      <div className="mb-4 space-y-1">
        <h2 className="text-lg font-semibold tracking-tight">{t("pricing.settingsTitle")}</h2>
        <p className="text-sm text-muted-foreground">{t("pricing.settingsSubtitle")}</p>
      </div>

      {!pricing.paymentEnabled && (
        <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-primary/20 bg-primary/5 px-3.5 py-3 text-sm text-muted-foreground">
          <InfoIcon className="mt-0.5 size-4 shrink-0 text-primary" />
          <p>{t("pricing.paymentDisabledBanner")}</p>
        </div>
      )}

      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void form.handleSubmit();
        }}
      >
        <form.Field name="questionPrice">
          {(field: AnyFieldApi) => {
            const error = firstErrorMessage(field.state.meta.errors);
            return (
              <div className="flex flex-col gap-2">
                <Label htmlFor={field.name}>{t("pricing.questionPrice")}</Label>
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

        <form.Field name="topupEnabled">
          {(field: AnyFieldApi) => (
            <div className="flex items-start justify-between gap-4 rounded-lg border border-border px-4 py-3">
              <div className="space-y-1">
                <Label htmlFor={field.name}>{t("pricing.topupEnabled")}</Label>
                <p className="text-sm text-muted-foreground">{t("pricing.topupEnabledHint")}</p>
              </div>
              <Switch
                id={field.name}
                checked={field.state.value as boolean}
                onCheckedChange={(v) => field.handleChange(v)}
              />
            </div>
          )}
        </form.Field>

        <div className="grid grid-cols-2 gap-4">
          <form.Field name="topupMin">
            {(field: AnyFieldApi) => {
              const error = firstErrorMessage(field.state.meta.errors);
              return (
                <div className="flex flex-col gap-2">
                  <Label htmlFor={field.name}>{t("pricing.topupMin")}</Label>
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
          <form.Field name="topupMax">
            {(field: AnyFieldApi) => {
              const error = firstErrorMessage(field.state.meta.errors);
              return (
                <div className="flex flex-col gap-2">
                  <Label htmlFor={field.name}>{t("pricing.topupMax")}</Label>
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
        </div>

        <Can code="pricing:update">
          <div>
            <Button type="submit" disabled={mutation.isPending}>
              {t("common.save")}
            </Button>
          </div>
        </Can>
      </form>
    </Card>
  );
}

function planSchema(t: TranslateFn) {
  return z
    .object({
      name: z.string().min(1, t("validation.nameRequired")).max(64, t("pricing.plan.nameMax")),
      description: z.string().max(200, t("pricing.plan.descriptionMax")),
      price: z
        .string()
        .refine((v) => Number.isFinite(Number(v)) && Number(v) > 0, t("validation.amountPositive")),
      credit: z
        .string()
        .refine((v) => Number.isFinite(Number(v)) && Number(v) > 0, t("validation.amountPositive")),
      sort: z.string().refine((v) => Number.isInteger(Number(v)), t("validation.required")),
      enabled: z.boolean(),
    })
    .refine((v) => Number(v.credit) > Number(v.price), {
      message: t("pricing.plan.creditGtPrice"),
      path: ["credit"],
    });
}

function useInvalidatePlans() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({
        queryKey: createConnectQueryKey({ schema: listPlans, cardinality: "finite" }),
      }),
      queryClient.invalidateQueries({
        queryKey: createConnectQueryKey({ schema: getPricing, cardinality: "finite" }),
      }),
    ]);
}

function PlanDialog({ mode, plan }: { mode: "create" | "edit"; plan?: Plan }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const invalidate = useInvalidatePlans();
  const createMut = useMutation(createPlan);
  const updateMut = useMutation(updatePlan);
  const pending = createMut.isPending || updateMut.isPending;

  const form = useForm({
    defaultValues: {
      name: plan?.name ?? "",
      description: plan?.description ?? "",
      price: plan ? centsToYuanInput(plan.priceCents) : "",
      credit: plan ? centsToYuanInput(plan.creditCents) : "",
      sort: String(plan?.sort ?? 0),
      enabled: plan?.enabled ?? true,
    },
    validators: { onChange: planSchema(t) },
    onSubmit: async ({ value }) => {
      try {
        const payload = {
          name: value.name,
          description: value.description,
          priceCents: yuanInputToCents(value.price),
          creditCents: yuanInputToCents(value.credit),
          sort: parseInt(value.sort, 10),
          enabled: value.enabled,
        };
        if (mode === "create") {
          await createMut.mutateAsync(payload);
          toast.success(t("pricing.planCreatedToast"));
        } else if (plan) {
          await updateMut.mutateAsync({ id: plan.id, ...payload });
          toast.success(t("pricing.planUpdatedToast"));
        }
        await invalidate();
        form.reset();
        setOpen(false);
      } catch (err) {
        toast.error(errMsg(err, t("register.failed")));
      }
    },
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {mode === "create" ? (
          <Button>
            <PlusIcon className="size-4" />
            {t("pricing.addPlan")}
          </Button>
        ) : (
          <Button variant="ghost" size="sm">
            {t("common.edit")}
          </Button>
        )}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{mode === "create" ? t("pricing.addPlan") : t("pricing.editPlan")}</DialogTitle>
          <DialogDescription>{t("pricing.plansSubtitle")}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void form.handleSubmit();
          }}
        >
          <form.Field name="name">
            {(field: AnyFieldApi) => {
              const error = firstErrorMessage(field.state.meta.errors);
              return (
                <div className="flex flex-col gap-2">
                  <Label htmlFor={field.name}>{t("common.name")}</Label>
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
          <form.Field name="description">
            {(field: AnyFieldApi) => {
              const error = firstErrorMessage(field.state.meta.errors);
              return (
                <div className="flex flex-col gap-2">
                  <Label htmlFor={field.name}>{t("common.description")}</Label>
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
          <div className="grid grid-cols-2 gap-4">
            <form.Field name="price">
              {(field: AnyFieldApi) => {
                const error = firstErrorMessage(field.state.meta.errors);
                return (
                  <div className="flex flex-col gap-2">
                    <Label htmlFor={field.name}>{t("pricing.plan.price")}</Label>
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
            <form.Field name="credit">
              {(field: AnyFieldApi) => {
                const error = firstErrorMessage(field.state.meta.errors);
                return (
                  <div className="flex flex-col gap-2">
                    <Label htmlFor={field.name}>{t("pricing.plan.credit")}</Label>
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
          </div>
          <form.Field name="sort">
            {(field: AnyFieldApi) => {
              const error = firstErrorMessage(field.state.meta.errors);
              return (
                <div className="flex flex-col gap-2">
                  <Label htmlFor={field.name}>{t("common.sort")}</Label>
                  <Input
                    id={field.name}
                    type="number"
                    value={field.state.value as string}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                  />
                  {error && <p className="text-destructive text-sm">{error}</p>}
                </div>
              );
            }}
          </form.Field>
          <form.Field name="enabled">
            {(field: AnyFieldApi) => (
              <div className="flex items-center justify-between">
                <Label htmlFor={field.name}>{t("common.status")}</Label>
                <Switch
                  id={field.name}
                  checked={field.state.value as boolean}
                  onCheckedChange={(v) => field.handleChange(v)}
                />
              </div>
            )}
          </form.Field>
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {mode === "create" ? t("common.create") : t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeletePlanDialog({ plan }: { plan: Plan }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const invalidate = useInvalidatePlans();
  const mutation = useMutation(deletePlan);

  const handleDelete = async () => {
    try {
      await mutation.mutateAsync({ id: plan.id });
      toast.success(t("pricing.planDeletedToast"));
      await invalidate();
      setOpen(false);
    } catch (err) {
      toast.error(errMsg(err, t("register.failed")));
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10 hover:text-destructive">
          {t("common.delete")}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("pricing.deletePlanTitle")}</DialogTitle>
          <DialogDescription>{t("pricing.deletePlanDesc", { name: plan.name })}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            {t("common.cancel")}
          </Button>
          <Button variant="destructive" disabled={mutation.isPending} onClick={() => void handleDelete()}>
            {t("common.delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const features = tableFeatures({});
const columnHelper = createColumnHelper<typeof features, Plan>();

function PlansCard({ questionPriceCents }: { questionPriceCents: bigint }) {
  const { t } = useI18n();
  const { data, isPending } = useQuery(listPlans, {});
  const plans = data?.plans ?? [];

  const columns = useMemo(
    () =>
      columnHelper.columns([
        columnHelper.accessor("name", { header: t("common.name") }),
        columnHelper.accessor("description", {
          header: t("common.description"),
          cell: (info) => info.getValue() || "—",
        }),
        columnHelper.accessor("priceCents", {
          header: t("pricing.plan.price"),
          cell: (info) => formatCents(info.getValue()),
        }),
        columnHelper.accessor("creditCents", {
          header: t("pricing.plan.credit"),
          cell: (info) => formatCents(info.getValue()),
        }),
        columnHelper.display({
          id: "perQuestion",
          header: t("pricing.plan.perQuestion"),
          cell: (info) => {
            const p = info.row.original;
            if (p.creditCents === 0n) return "—";
            const cents = (Number(p.priceCents) / Number(p.creditCents)) * Number(questionPriceCents);
            return formatCents(cents);
          },
        }),
        columnHelper.display({
          id: "savings",
          header: t("pricing.plan.savings"),
          cell: (info) => {
            const p = info.row.original;
            if (p.creditCents === 0n) return "—";
            const pct = (1 - Number(p.priceCents) / Number(p.creditCents)) * 100;
            return `${pct.toFixed(1)}%`;
          },
        }),
        columnHelper.accessor("sort", { header: t("common.sort") }),
        columnHelper.display({
          id: "status",
          header: t("common.status"),
          cell: (info) => (
            <Badge variant={info.row.original.enabled ? "default" : "outline"}>
              {info.row.original.enabled ? t("common.enabled") : t("common.disabled")}
            </Badge>
          ),
        }),
        columnHelper.display({
          id: "actions",
          header: t("common.actions"),
          cell: (info) => {
            const p = info.row.original;
            return (
              <div className="flex justify-end gap-2">
                <Can code="plan:update">
                  <PlanDialog mode="edit" plan={p} />
                </Can>
                <Can code="plan:delete">
                  <DeletePlanDialog plan={p} />
                </Can>
              </div>
            );
          },
        }),
      ]),
    [t, questionPriceCents],
  );

  const table = useTable({ features, data: plans, columns });

  return (
    <Card className="flex min-h-0 flex-1 flex-col gap-0 overflow-hidden py-0">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b bg-card px-4 py-3">
        <div className="space-y-1">
          <h2 className="text-sm font-medium">{t("pricing.plansTitle")}</h2>
          <p className="text-xs text-muted-foreground">{t("pricing.plansSubtitle")}</p>
        </div>
        <Can code="plan:create">
          <PlanDialog mode="create" />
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
    </Card>
  );
}

function PricingPage() {
  const { t } = useI18n();
  const { data, isPending } = useQuery(getPricing, {});

  return (
    <div className="flex h-full min-h-0 flex-col gap-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t("pricing.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("pricing.subtitle")}</p>
      </div>

      {isPending || !data ? (
        <Card className="max-w-2xl p-6 text-sm text-muted-foreground">{t("common.loading")}</Card>
      ) : (
        <PricingSettingsForm pricing={data} />
      )}

      <PlansCard questionPriceCents={data?.questionPriceCents ?? 0n} />
    </div>
  );
}
