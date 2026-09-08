import { ConnectError } from "@connectrpc/connect";
import { createConnectQueryKey, useMutation, useQuery } from "@connectrpc/connect-query";
import { type AnyFieldApi, useForm } from "@tanstack/react-form";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  DoorOpenIcon,
  DownloadIcon,
  MoreVerticalIcon,
  PlusIcon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { ExamRoom } from "@/gen/zerx/v1/exam_pb";
import {
  createExamRoom,
  deleteExamRoom,
  listExamRooms,
  updateExamRoom,
} from "@/gen/zerx/v1/exam-ExamRoomService_connectquery";
import { downloadBlob } from "@/lib/download";
import { firstErrorMessage } from "@/lib/form";
import { useI18n, type TranslateFn } from "@/lib/i18n";
import { authedFetch } from "@/lib/transport";

export const Route = createFileRoute("/app/rooms")({ component: RoomsPage });

function useInvalidateRooms() {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({
      queryKey: createConnectQueryKey({ schema: listExamRooms, cardinality: "finite" }),
    });
}

function errMsg(err: unknown, fallback: string) {
  return err instanceof ConnectError ? err.message : fallback;
}

function roomSchema(t: TranslateFn) {
  return z.object({
    name: z.string().min(1, t("validation.nameRequired")).max(100, t("examRooms.nameMax")),
    description: z.string().max(500, t("examRooms.descriptionMax")),
    status: z.boolean(),
  });
}

function RoomsPage() {
  const { t } = useI18n();
  const { data, isPending } = useQuery(listExamRooms, {
    page: { page: 1, pageSize: 100 },
    keyword: "",
  });
  const rooms = data?.examRooms ?? [];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">{t("app.rooms.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("app.rooms.subtitle")}</p>
        </div>
        <CreateRoomDialog />
      </div>

      {isPending ? (
        <p className="py-16 text-center text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : rooms.length === 0 ? (
        <Card className="flex flex-col items-center gap-3 py-16 text-center">
          <DoorOpenIcon className="size-10 text-muted-foreground" />
          <p className="text-lg font-medium">{t("app.rooms.emptyTitle")}</p>
          <p className="max-w-sm text-sm text-muted-foreground">{t("app.rooms.emptyDesc")}</p>
          <CreateRoomDialog />
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {rooms.map((room) => (
            <RoomCard key={String(room.id)} room={room} />
          ))}
        </div>
      )}
    </div>
  );
}

function RoomCard({ room }: { room: ExamRoom }) {
  const { t } = useI18n();
  const invalidate = useInvalidateRooms();
  const updateMutation = useMutation(updateExamRoom);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const toggleStatus = async () => {
    try {
      await updateMutation.mutateAsync({
        id: room.id,
        name: room.name,
        description: room.description,
        status: !room.status,
      });
      toast.success(t("app.rooms.statusUpdatedToast"));
      await invalidate();
    } catch (err) {
      toast.error(errMsg(err, t("register.failed")));
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const res = await authedFetch(`/api/export/exam-rooms/${String(room.id)}`);
      if (!res.ok) {
        toast.error(t("app.rooms.exportFailed"));
        return;
      }
      downloadBlob(await res.blob(), `${room.name}.xlsx`);
    } finally {
      setExporting(false);
    }
  };

  return (
    <Card className="relative gap-3 p-5 transition-shadow hover:shadow-md">
      <div className="absolute top-4 right-4 z-10">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={t("app.rooms.moreActions")}
            >
              <MoreVerticalIcon className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={(e) => { e.preventDefault(); setEditOpen(true); }}>
              {t("common.edit")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={(e) => { e.preventDefault(); void toggleStatus(); }}>
              {room.status ? t("app.rooms.disable") : t("app.rooms.enable")}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={exporting} onSelect={(e) => { e.preventDefault(); void handleExport(); }}>
              <DownloadIcon className="size-4" />
              {t("common.export")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onSelect={(e) => { e.preventDefault(); setDeleteOpen(true); }}
            >
              {t("common.delete")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <Link to="/app/rooms/$id" params={{ id: String(room.id) }} className="flex flex-col gap-3">
        <div className="flex items-center gap-2 pr-8">
          <DoorOpenIcon className="size-5 shrink-0 text-primary" />
          <span className="truncate font-semibold">{room.name}</span>
        </div>
        <p className="line-clamp-2 min-h-10 text-sm text-muted-foreground">
          {room.description || "—"}
        </p>
        <div className="flex items-center gap-2 text-sm">
          <Badge variant={room.status ? "default" : "secondary"}>
            {room.status ? t("common.enabled") : t("common.disabled")}
          </Badge>
          <span className="text-muted-foreground">
            {String(room.questionCount)} {t("examRooms.questionCount")}
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          {t("common.created")}: {new Date(room.createdAt).toLocaleString()}
        </p>
      </Link>

      <EditRoomDialog room={room} open={editOpen} onOpenChange={setEditOpen} />
      <DeleteRoomDialog room={room} open={deleteOpen} onOpenChange={setDeleteOpen} />
    </Card>
  );
}

function TextField({ field, label }: { field: AnyFieldApi; label: string }) {
  const error = firstErrorMessage(field.state.meta.errors);
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={field.name}>{label}</Label>
      <Input
        id={field.name}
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

function CreateRoomDialog() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const invalidate = useInvalidateRooms();
  const mutation = useMutation(createExamRoom);

  const form = useForm({
    defaultValues: { name: "", description: "", status: true },
    validators: { onChange: roomSchema(t) },
    onSubmit: async ({ value }) => {
      try {
        await mutation.mutateAsync(value);
        toast.success(t("app.rooms.createdToast"));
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
          {t("app.rooms.create")}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("app.rooms.createTitle")}</DialogTitle>
          <DialogDescription>{t("app.rooms.createDesc")}</DialogDescription>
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

function EditRoomDialog({
  room,
  open,
  onOpenChange,
}: {
  room: ExamRoom;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const invalidate = useInvalidateRooms();
  const mutation = useMutation(updateExamRoom);

  const form = useForm({
    defaultValues: { name: room.name, description: room.description, status: room.status },
    validators: { onChange: roomSchema(t) },
    onSubmit: async ({ value }) => {
      try {
        await mutation.mutateAsync({ id: room.id, ...value });
        toast.success(t("app.rooms.updatedToast"));
        await invalidate();
        onOpenChange(false);
      } catch (err) {
        toast.error(errMsg(err, t("register.failed")));
      }
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("app.rooms.editTitle")}</DialogTitle>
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

function DeleteRoomDialog({
  room,
  open,
  onOpenChange,
}: {
  room: ExamRoom;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const invalidate = useInvalidateRooms();
  const mutation = useMutation(deleteExamRoom);

  const handleDelete = async () => {
    try {
      await mutation.mutateAsync({ id: room.id });
      toast.success(t("app.rooms.deletedToast"));
      await invalidate();
      onOpenChange(false);
    } catch (err) {
      toast.error(errMsg(err, t("register.failed")));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("app.rooms.deleteTitle")}</DialogTitle>
          <DialogDescription>{t("app.rooms.deleteDesc", { name: room.name })}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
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
