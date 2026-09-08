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
import { SearchIcon } from "lucide-react";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { PageTemplate } from "@/gen/zerx/v1/template_pb";
import {
  deletePageTemplate,
  listAllPageTemplates,
} from "@/gen/zerx/v1/template-PageTemplateService_connectquery";
import { useI18n } from "@/lib/i18n";

const PAGE_SIZE = 10;

export const Route = createFileRoute("/_authed/page-templates")({ component: PageTemplatesPage });

function useInvalidatePageTemplates() {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({
      queryKey: createConnectQueryKey({ schema: listAllPageTemplates, cardinality: "finite" }),
    });
}

const features = tableFeatures({});
const columnHelper = createColumnHelper<typeof features, PageTemplate>();

function DeletePageTemplateDialog({ template, onDone }: { template: PageTemplate; onDone: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const mut = useMutation(deletePageTemplate);

  const handleDelete = async () => {
    try {
      await mut.mutateAsync({ id: template.id });
      toast.success(t("pageTemplates.deletedToast"));
      onDone();
      setOpen(false);
    } catch (err) {
      toast.error(err instanceof ConnectError ? err.message : t("register.failed"));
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
          <DialogTitle>{t("common.delete")}</DialogTitle>
          <DialogDescription className="font-mono text-xs">
            {template.host} · {template.signature}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            {t("common.cancel")}
          </Button>
          <Button variant="destructive" disabled={mut.isPending} onClick={() => void handleDelete()}>
            {t("common.delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PageTemplatesPage() {
  const { t } = useI18n();
  const invalidate = useInvalidatePageTemplates();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [hostInput, setHostInput] = useState("");
  const [host, setHost] = useState("");

  const { data, isPending } = useQuery(listAllPageTemplates, {
    page: { page, pageSize },
    host,
  });

  const templates = data?.templates ?? [];
  const total = data ? Number(data.total) : 0;

  const columns = useMemo(
    () => columnHelper.columns([
      columnHelper.accessor("host", {
        header: t("pageTemplates.host"),
      }),
      columnHelper.accessor("signature", {
        header: t("pageTemplates.signature"),
        cell: (info) => <span className="font-mono text-xs">{info.getValue()}</span>,
      }),
      columnHelper.accessor("version", {
        header: t("pageTemplates.version"),
      }),
      columnHelper.accessor("hits", {
        header: t("pageTemplates.hits"),
        cell: (info) => Number(info.getValue()),
      }),
      columnHelper.accessor("failures", {
        header: t("pageTemplates.failures"),
        cell: (info) => (
          <span className="inline-flex items-center gap-2">
            {info.getValue()}
            {info.row.original.disabled ? (
              <Badge variant="destructive">{t("pageTemplates.disabled")}</Badge>
            ) : null}
          </span>
        ),
      }),
      columnHelper.accessor("createdBy", {
        header: t("pageTemplates.createdBy"),
        cell: (info) => String(info.getValue()),
      }),
      columnHelper.accessor("updatedAt", {
        header: t("common.updated"),
        cell: (info) => new Date(info.getValue()).toLocaleString(),
      }),
      columnHelper.display({
        id: "actions",
        header: t("common.actions"),
        cell: (info) => (
          <Can code="pageTemplate:delete">
            <DeletePageTemplateDialog template={info.row.original} onDone={() => void invalidate()} />
          </Can>
        ),
      }),
    ]),
    [t, invalidate],
  );

  const table = useTable({ features, data: templates, columns });

  const applyFilters = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setHost(hostInput.trim());
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t("pageTemplates.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("pageTemplates.subtitle")}</p>
      </div>

      <Card className="flex min-h-0 flex-1 flex-col gap-0 overflow-hidden py-0">
        <div className="flex flex-wrap items-center gap-2 border-b bg-card px-4 py-3">
          <form className="flex items-center gap-2" onSubmit={applyFilters}>
            <div className="relative w-full max-w-xs">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder={t("pageTemplates.hostPlaceholder")}
                value={hostInput}
                onChange={(e) => setHostInput(e.target.value)}
                className="pl-8"
              />
            </div>
            <Button type="submit" variant="secondary">
              {t("common.search")}
            </Button>
          </form>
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
