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
import { DownloadIcon, PlusIcon, SearchIcon, Trash2Icon } from "lucide-react";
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
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { ExamRoom } from "@/gen/zerx/v1/exam_pb";
import {
  createExamRoom,
  deleteExamRoom,
  listExamRooms,
  purgeExamRoom,
  restoreExamRoom,
  updateExamRoom,
} from "@/gen/zerx/v1/exam-ExamRoomService_connectquery";
import { downloadBlob } from "@/lib/download";
import { firstErrorMessage } from "@/lib/form";
import { useI18n, type TranslateFn } from "@/lib/i18n";
import { usePermissions } from "@/lib/permissions";
import { authedFetch } from "@/lib/transport";

const PAGE_SIZE = 10;

export const Route = createFileRoute("/_authed/exam-rooms")({ component: ExamRoomsPage });

function useInvalidateExamRooms() {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({
      queryKey: createConnectQueryKey({ schema: listExamRooms, cardinality: "finite" }),
    });
}

function errMsg(err: unknown, fallback: string) {
  return err instanceof ConnectError ? err.message : fallback;
}

function TextField({
  field,
  label,
  disabled,
}: {
  field: AnyFieldApi;
  label: string;
  disabled?: boolean;
}) {
  const error = firstErrorMessage(field.state.meta.errors);
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={field.name}>{label}</Label>
      <Input
        id={field.name}
        disabled={disabled}
        value={field.state.value as string}
        onBlur={field.handleBlur}
        onChange={(e) => field.handleChange(e.target.value)}
      />
      {error && <p className="text-destructive text-sm">{error}</p>}
    </div>
  );
}

function StatusField({ field }: { field: AnyFieldApi }) {
  const { t } = useI18n();
  return (
    <div className="flex items-center justify-between">
      <Label htmlFor={field.name}>{t("common.status")}</Label>
      <Switch
        id={field.name}
        checked={field.state.value as boolean}
        onCheckedChange={(v) => field.handleChange(v)}
      />
    </div>
  );
}


const features = tableFeatures({});
const columnHelper = createColumnHelper<typeof features, ExamRoom>();

function ExamRoomsPage() {
  const { t } = useI18n();
  const { roles } = usePermissions();
  const isAdmin = roles.includes("admin");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [keywordInput, setKeywordInput] = useState("");
  const [keyword, setKeyword] = useState("");
  // Admin-only trash view: soft-deleted rooms, purgeable for good.
  const [trash, setTrash] = useState(false);

  const { data, isPending } = useQuery(listExamRooms, {
    page: { page, pageSize },
    keyword,
    deleted: trash,
  });

  const rooms = data?.examRooms ?? [];
  const total = data ? Number(data.total) : 0;

  const columns = useMemo(
    () => columnHelper.columns([
      columnHelper.accessor("id", {
        header: t("common.id"),
        cell: (info) => String(info.getValue()),
      }),
      columnHelper.accessor("name", { header: t("common.name") }),
      ...(isAdmin
        ? [
            columnHelper.accessor("ownerName", {
              header: t("examRooms.owner"),
              cell: (info) => info.getValue() || (info.row.original.ownerId === 0n ? "—" : String(info.row.original.ownerId)),
            }),
          ]
        : []),
      columnHelper.accessor("status", {
        header: t("common.status"),
        cell: (info) => (
          <Badge variant={info.getValue() ? "default" : "secondary"}>
            {info.getValue() ? t("common.enabled") : t("common.disabled")}
          </Badge>
        ),
      }),
      columnHelper.accessor("questionCount", {
        header: t("examRooms.questionCount"),
        cell: (info) => String(info.getValue()),
      }),
      columnHelper.accessor("createdAt", {
        header: t("common.created"),
        cell: (info) => new Date(info.getValue()).toLocaleString(),
      }),
      ...(trash
        ? [
            columnHelper.accessor("deletedAt", {
              header: t("examRooms.deletedAt"),
              cell: (info) => new Date(info.getValue()).toLocaleString(),
            }),
          ]
        : []),
      columnHelper.display({
        id: "actions",
        header: () => <span className="sr-only">{t("common.actions")}</span>,
        cell: (info) => <ExamRoomRowActions room={info.row.original} trash={trash} />,
      }),
    ]),
    [t, isAdmin, trash],
  );

  const table = useTable({ features, data: rooms, columns });

  const applySearch = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setKeyword(keywordInput.trim());
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">{t("examRooms.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("examRooms.subtitle")}</p>
        </div>
        <Can code="examRoom:create">
          <CreateExamRoomDialog />
        </Can>
      </div>

      <Card className="flex min-h-0 flex-1 flex-col gap-0 overflow-hidden py-0">
        <div className="flex flex-wrap items-center gap-2 border-b bg-card px-4 py-3">
          <form className="flex items-center gap-2" onSubmit={applySearch}>
            <div className="relative w-full max-w-xs">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder={t("examRooms.searchPlaceholder")}
                value={keywordInput}
                onChange={(e) => setKeywordInput(e.target.value)}
                className="pl-8"
              />
            </div>
            <Button type="submit" variant="secondary">
              {t("common.search")}
            </Button>
          </form>
          {isAdmin && (
            <Tabs
              className="ml-auto"
              value={trash ? "trash" : "live"}
              onValueChange={(v) => {
                setTrash(v === "trash");
                setPage(1);
              }}
            >
              <TabsList>
                <TabsTrigger value="live">{t("examRooms.viewLive")}</TabsTrigger>
                <TabsTrigger value="trash">
                  <Trash2Icon className="size-4" />
                  {t("examRooms.viewTrash")}
                </TabsTrigger>
              </TabsList>
            </Tabs>
          )}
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

function examRoomSchema(t: TranslateFn) {
  return z.object({
    name: z.string().min(1, t("validation.nameRequired")).max(100, t("examRooms.nameMax")),
    description: z.string().max(500, t("examRooms.descriptionMax")),
    status: z.boolean(),
  });
}

function CreateExamRoomDialog() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const invalidate = useInvalidateExamRooms();
  const mutation = useMutation(createExamRoom);

  const form = useForm({
    defaultValues: {
      name: "",
      description: "",
      status: true,
    },
    validators: { onChange: examRoomSchema(t) },
    onSubmit: async ({ value }) => {
      try {
        await mutation.mutateAsync(value);
        toast.success(t("examRooms.createdToast"));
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
        <Button>
          <PlusIcon className="size-4" />
          {t("examRooms.add")}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("examRooms.addTitle")}</DialogTitle>
          <DialogDescription>{t("examRooms.addDesc")}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void form.handleSubmit();
          }}
        >
          <form.Field name="name">
            {(field) => <TextField field={field} label={t("common.name")} />}
          </form.Field>
          <form.Field name="description">
            {(field) => <TextField field={field} label={t("common.description")} />}
          </form.Field>
          <form.Field name="status">{(field) => <StatusField field={field} />}</form.Field>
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

function ExamRoomRowActions({ room, trash }: { room: ExamRoom; trash: boolean }) {
  return (
    <div className="flex flex-wrap justify-end gap-1">
      {!trash && (
        <>
          <Can code="examRoom:export">
            <ExportExamRoomButton room={room} />
          </Can>
          <Can code="examRoom:update">
            <EditExamRoomDialog room={room} />
          </Can>
          <Can code="examRoom:delete">
            <DeleteExamRoomDialog room={room} />
          </Can>
        </>
      )}
      {trash && (
        <Can code="examRoom:restore">
          <RestoreExamRoomButton room={room} />
        </Can>
      )}
      <Can code="examRoom:purge">
        <PurgeExamRoomDialog room={room} />
      </Can>
    </div>
  );
}

function ExportExamRoomButton({ room }: { room: ExamRoom }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);

  const handleExport = async () => {
    setBusy(true);
    try {
      const res = await authedFetch(`/api/export/exam-rooms/${String(room.id)}`);
      if (!res.ok) {
        toast.error(t("examRooms.exportFailed"));
        return;
      }
      downloadBlob(await res.blob(), `${room.name}.xlsx`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button variant="ghost" size="sm" disabled={busy} onClick={() => void handleExport()}>
      <DownloadIcon className="size-4" />
      {t("common.export")}
    </Button>
  );
}

function EditExamRoomDialog({ room }: { room: ExamRoom }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const invalidate = useInvalidateExamRooms();
  const mutation = useMutation(updateExamRoom);

  const form = useForm({
    defaultValues: {
      name: room.name,
      description: room.description,
      status: room.status,
    },
    validators: { onChange: examRoomSchema(t) },
    onSubmit: async ({ value }) => {
      try {
        await mutation.mutateAsync({ id: room.id, ...value });
        toast.success(t("examRooms.updatedToast"));
        await invalidate();
        setOpen(false);
      } catch (err) {
        toast.error(errMsg(err, t("register.failed")));
      }
    },
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm">
          {t("common.edit")}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("examRooms.editTitle")}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void form.handleSubmit();
          }}
        >
          <form.Field name="name">
            {(field) => <TextField field={field} label={t("common.name")} />}
          </form.Field>
          <form.Field name="description">
            {(field) => <TextField field={field} label={t("common.description")} />}
          </form.Field>
          <form.Field name="status">{(field) => <StatusField field={field} />}</form.Field>
          <DialogFooter>
            <Button type="submit" disabled={mutation.isPending}>
              {t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteExamRoomDialog({ room }: { room: ExamRoom }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const invalidate = useInvalidateExamRooms();
  const mutation = useMutation(deleteExamRoom);

  const handleDelete = async () => {
    try {
      await mutation.mutateAsync({ id: room.id });
      toast.success(t("examRooms.deletedToast"));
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
          <DialogTitle>{t("examRooms.deleteTitle")}</DialogTitle>
          <DialogDescription>{t("examRooms.deleteDesc", { name: room.name })}</DialogDescription>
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

// RestoreExamRoomButton brings a trashed room (with the reports, questions and
// screenshots deleted alongside it) back to the live list. Admin only.
function RestoreExamRoomButton({ room }: { room: ExamRoom }) {
  const { t } = useI18n();
  const invalidate = useInvalidateExamRooms();
  const mutation = useMutation(restoreExamRoom);

  const handleRestore = async () => {
    try {
      await mutation.mutateAsync({ id: room.id });
      toast.success(t("examRooms.restoredToast"));
      await invalidate();
    } catch (err) {
      toast.error(errMsg(err, t("register.failed")));
    }
  };

  return (
    <Button variant="ghost" size="sm" disabled={mutation.isPending} onClick={() => void handleRestore()}>
      {t("examRooms.restore")}
    </Button>
  );
}

// PurgeExamRoomDialog permanently removes a room (live or already in the
// trash) with all its reports, questions and screenshots. Admin only.
function PurgeExamRoomDialog({ room }: { room: ExamRoom }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const invalidate = useInvalidateExamRooms();
  const mutation = useMutation(purgeExamRoom);

  const handlePurge = async () => {
    try {
      await mutation.mutateAsync({ id: room.id });
      toast.success(t("examRooms.purgedToast"));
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
          {t("examRooms.purge")}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("examRooms.purgeTitle")}</DialogTitle>
          <DialogDescription>
            {t("examRooms.purgeDesc", { name: room.name, count: Number(room.questionCount) })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            {t("common.cancel")}
          </Button>
          <Button variant="destructive" disabled={mutation.isPending} onClick={() => void handlePurge()}>
            {t("examRooms.purge")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
