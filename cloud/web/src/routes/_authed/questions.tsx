import type { JsonValue } from "@bufbuild/protobuf";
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
import {
  CheckCircle2Icon,
  DoorOpenIcon,
  ExternalLinkIcon,
  FileTextIcon,
  GlobeIcon,
  ImageIcon,
  InfoIcon,
  SearchIcon,
  Trash2Icon,
} from "lucide-react";
import { Fragment, type FormEvent, useMemo, useState } from "react";
import { toast } from "sonner";

import { Can } from "@/components/can";
import { DetailPanel, DetailRow } from "@/components/detail-panel";
import { Pagination } from "@/components/pagination";
import { ScreenshotLightbox } from "@/components/screenshot-lightbox";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { GetQuestionResponse, Question } from "@/gen/zerx/v1/exam_pb";
import { listExamRooms } from "@/gen/zerx/v1/exam-ExamRoomService_connectquery";
import {
  deleteQuestion,
  deleteQuestions,
  getQuestion,
  listQuestions,
  purgeQuestions,
} from "@/gen/zerx/v1/exam-QuestionService_connectquery";
import { cn } from "@/lib/utils";
import { useI18n, type TranslateFn } from "@/lib/i18n";
import { usePermissions } from "@/lib/permissions";

const PAGE_SIZE = 10;
const QUESTION_TYPES = ["single", "multiple", "judge", "fill", "short", "unknown"] as const;
const ALL_TYPES = "_all";

export const Route = createFileRoute("/_authed/questions")({ component: QuestionsPage });

function useInvalidateQuestions() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({
      queryKey: createConnectQueryKey({ schema: listQuestions, cardinality: "finite" }),
    });
    void queryClient.invalidateQueries({
      queryKey: createConnectQueryKey({ schema: listExamRooms, cardinality: "finite" }),
    });
  };
}

function errMsg(err: unknown, fallback: string) {
  return err instanceof ConnectError ? err.message : fallback;
}

function questionTypeLabel(t: TranslateFn, type: string) {
  return t(`questions.type.${type}`);
}

const features = tableFeatures({});
const columnHelper = createColumnHelper<typeof features, Question>();

function QuestionsPage() {
  const { t } = useI18n();
  const { roles } = usePermissions();
  const isAdmin = roles.includes("admin");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [keywordInput, setKeywordInput] = useState("");
  const [keyword, setKeyword] = useState("");
  const [examRoomFilter, setExamRoomFilter] = useState<bigint>(0n);
  const [typeFilter, setTypeFilter] = useState("");
  const [sort, setSort] = useState<"latest" | "index">("latest");
  // Admin-only trash view: soft-deleted questions, purgeable for good. The
  // detail dialog only resolves live questions, so row click is off here.
  const [trash, setTrash] = useState(false);
  const [detailId, setDetailId] = useState<bigint | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<bigint>>(() => new Set());

  const { data: roomsData } = useQuery(listExamRooms, {
    page: { page: 1, pageSize: 100 },
    keyword: "",
  });
  const rooms = roomsData?.examRooms ?? [];

  const { data, isPending } = useQuery(listQuestions, {
    page: { page, pageSize },
    examRoomId: examRoomFilter,
    keyword,
    type: typeFilter,
    sort,
    deleted: trash,
  });

  const questions = useMemo(() => data?.questions ?? [], [data]);
  const total = data ? Number(data.total) : 0;

  // Selection is scoped to the ids currently on screen: anything that left
  // the page (filter / pagination / deletion) is dropped so the batch action
  // never targets rows the operator can no longer see.
  const visibleIds = useMemo(() => new Set(questions.map((q) => q.id)), [questions]);
  const selectedVisible = useMemo(
    () => [...selected].filter((id) => visibleIds.has(id)),
    [selected, visibleIds],
  );
  const allVisibleSelected = questions.length > 0 && selectedVisible.length === questions.length;

  const columns = useMemo(
    () => columnHelper.columns([
      columnHelper.display({
        id: "select",
        header: () => (
          <Checkbox
            aria-label={t("questions.selectAll")}
            checked={allVisibleSelected ? true : selectedVisible.length > 0 ? "indeterminate" : false}
            onCheckedChange={(v) => setSelected(v === true ? new Set(visibleIds) : new Set())}
          />
        ),
        cell: (info) => (
          <Checkbox
            aria-label={t("questions.selectRow")}
            checked={selected.has(info.row.original.id)}
            onCheckedChange={(v) =>
              setSelected((prev) => {
                const next = new Set(prev);
                if (v === true) next.add(info.row.original.id);
                else next.delete(info.row.original.id);
                return next;
              })
            }
          />
        ),
      }),
      columnHelper.accessor("id", {
        header: t("common.id"),
        cell: (info) => String(info.getValue()),
      }),
      columnHelper.accessor("examRoomName", { header: t("questions.examRoom") }),
      columnHelper.accessor("index", {
        header: t("questions.index"),
        cell: (info) => info.getValue() ?? "—",
      }),
      columnHelper.accessor("type", {
        header: t("common.type"),
        cell: (info) => <Badge variant="outline">{questionTypeLabel(t, info.getValue())}</Badge>,
      }),
      columnHelper.accessor("stem", {
        header: t("questions.stem"),
        cell: (info) => (
          <span className="block max-w-xs truncate" title={info.getValue()}>
            {info.getValue()}
          </span>
        ),
      }),
      columnHelper.accessor("options", {
        header: t("questions.optionsCount"),
        cell: (info) => info.getValue().length,
      }),
      columnHelper.accessor("score", {
        header: t("questions.score"),
        cell: (info) => info.getValue() ?? "—",
      }),
      columnHelper.accessor("answer", {
        header: t("questions.answer"),
        cell: (info) => {
          const answer = info.getValue();
          return answer ? (
            <span className="block max-w-32 truncate" title={answer}>
              {answer}
            </span>
          ) : (
            "—"
          );
        },
      }),
      columnHelper.accessor("pageTitle", {
        header: t("questions.pageTitle"),
        cell: (info) => (
          <span className="block max-w-xs truncate" title={info.row.original.pageUrl}>
            {info.getValue()}
          </span>
        ),
      }),
      columnHelper.accessor("createdAt", {
        header: t("common.created"),
        cell: (info) => new Date(info.getValue()).toLocaleString(),
      }),
      ...(trash
        ? [
            columnHelper.accessor("deletedAt", {
              header: t("questions.deletedAt"),
              cell: (info) => new Date(info.getValue()).toLocaleString(),
            }),
          ]
        : []),
      columnHelper.display({
        id: "actions",
        header: () => <span className="sr-only">{t("common.actions")}</span>,
        cell: (info) => (
          <QuestionRowActions question={info.row.original} trash={trash} onView={setDetailId} />
        ),
      }),
    ]),
    [t, selected, selectedVisible.length, allVisibleSelected, visibleIds, trash],
  );

  const table = useTable({ features, data: questions, columns });

  const applySearch = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setKeyword(keywordInput.trim());
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t("questions.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("questions.subtitle")}</p>
      </div>

      <Card className="flex min-h-0 flex-1 flex-col gap-0 overflow-hidden py-0">
        <div className="flex flex-wrap items-center gap-2 border-b bg-card px-4 py-3">
          <form className="flex items-center gap-2" onSubmit={applySearch}>
            <div className="relative w-full max-w-xs">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder={t("questions.searchPlaceholder")}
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
            value={String(examRoomFilter)}
            onValueChange={(v) => {
              setExamRoomFilter(BigInt(v));
              setPage(1);
            }}
          >
            <SelectTrigger className="w-48">
              <SelectValue placeholder={t("questions.allRooms")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="0">{t("questions.allRooms")}</SelectItem>
              {rooms.map((room) => (
                <SelectItem key={String(room.id)} value={String(room.id)}>
                  {room.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={typeFilter === "" ? ALL_TYPES : typeFilter}
            onValueChange={(v) => {
              setTypeFilter(v === ALL_TYPES ? "" : v);
              setPage(1);
            }}
          >
            <SelectTrigger className="w-40">
              <SelectValue placeholder={t("questions.allTypes")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_TYPES}>{t("questions.allTypes")}</SelectItem>
              {QUESTION_TYPES.map((type) => (
                <SelectItem key={type} value={type}>
                  {questionTypeLabel(t, type)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={sort}
            onValueChange={(v) => {
              setSort(v as typeof sort);
              setPage(1);
            }}
          >
            <SelectTrigger className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="latest">{t("questions.sortLatest")}</SelectItem>
              <SelectItem value="index">{t("questions.sortIndex")}</SelectItem>
            </SelectContent>
          </Select>

          {isAdmin && (
            <Tabs
              value={trash ? "trash" : "live"}
              onValueChange={(v) => {
                setTrash(v === "trash");
                setSelected(new Set());
                setPage(1);
              }}
            >
              <TabsList>
                <TabsTrigger value="live">{t("questions.viewLive")}</TabsTrigger>
                <TabsTrigger value="trash">
                  <Trash2Icon className="size-4" />
                  {t("questions.viewTrash")}
                </TabsTrigger>
              </TabsList>
            </Tabs>
          )}

          <div className="ml-auto flex items-center gap-2">
            {!trash && (
              <Can code="question:delete">
                <BatchDeleteQuestionsDialog
                  ids={selectedVisible}
                  onDeleted={() => setSelected(new Set())}
                />
              </Can>
            )}
            <Can code="question:purge">
              <PurgeQuestionsDialog ids={selectedVisible} batch onPurged={() => setSelected(new Set())} />
            </Can>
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
                <TableRow
                  key={row.id}
                  className={trash ? undefined : "cursor-pointer"}
                  onClick={trash ? undefined : () => setDetailId(row.original.id)}
                >
                  {row.getAllCells().map((cell) => (
                    <TableCell
                      key={cell.id}
                      onClick={cell.column.id === "actions" || cell.column.id === "select" ? (e) => e.stopPropagation() : undefined}
                    >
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

      <QuestionDetailDialog id={detailId} onOpenChange={(open) => !open && setDetailId(null)} />
    </div>
  );
}

function QuestionRowActions({
  question,
  trash,
  onView,
}: {
  question: Question;
  trash: boolean;
  onView: (id: bigint) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap justify-end gap-1">
      {!trash && (
        <>
          <Button variant="ghost" size="sm" onClick={() => onView(question.id)}>
            {t("questions.view")}
          </Button>
          <Can code="question:delete">
            <DeleteQuestionDialog question={question} />
          </Can>
        </>
      )}
      <Can code="question:purge">
        <PurgeQuestionsDialog ids={[question.id]} />
      </Can>
    </div>
  );
}

function DeleteQuestionDialog({ question }: { question: Question }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const invalidate = useInvalidateQuestions();
  const mutation = useMutation(deleteQuestion);

  const handleDelete = async () => {
    try {
      await mutation.mutateAsync({ id: question.id });
      toast.success(t("questions.deletedToast"));
      invalidate();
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
          <DialogTitle>{t("questions.deleteTitle")}</DialogTitle>
          <DialogDescription>{t("questions.deleteDesc")}</DialogDescription>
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

function BatchDeleteQuestionsDialog({ ids, onDeleted }: { ids: bigint[]; onDeleted: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const invalidate = useInvalidateQuestions();
  const mutation = useMutation(deleteQuestions);

  const handleDelete = async () => {
    try {
      const res = await mutation.mutateAsync({ ids });
      toast.success(t("questions.batchDeletedToast", { count: Number(res.deleted) }));
      onDeleted();
      invalidate();
      setOpen(false);
    } catch (err) {
      toast.error(errMsg(err, t("register.failed")));
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          disabled={ids.length === 0}
          className="ml-auto text-destructive hover:bg-destructive/10 hover:text-destructive"
        >
          <Trash2Icon className="size-4" />
          {t("questions.batchDelete", { count: ids.length })}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("questions.batchDeleteTitle")}</DialogTitle>
          <DialogDescription>{t("questions.batchDeleteDesc", { count: ids.length })}</DialogDescription>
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

// PurgeQuestionsDialog permanently removes the given questions (live or
// already in the trash). batch renders the toolbar trigger, otherwise the
// per-row one. Admin only.
function PurgeQuestionsDialog({
  ids,
  batch = false,
  onPurged,
}: {
  ids: bigint[];
  batch?: boolean;
  onPurged?: () => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const invalidate = useInvalidateQuestions();
  const mutation = useMutation(purgeQuestions);

  const handlePurge = async () => {
    try {
      const res = await mutation.mutateAsync({ ids });
      toast.success(t("questions.purgedToast", { count: Number(res.purged) }));
      onPurged?.();
      invalidate();
      setOpen(false);
    } catch (err) {
      toast.error(errMsg(err, t("register.failed")));
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {batch ? (
          <Button
            variant="outline"
            size="sm"
            disabled={ids.length === 0}
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2Icon className="size-4" />
            {t("questions.batchPurge", { count: ids.length })}
          </Button>
        ) : (
          <Button variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10 hover:text-destructive">
            {t("questions.purge")}
          </Button>
        )}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("questions.purgeTitle")}</DialogTitle>
          <DialogDescription>{t("questions.purgeDesc", { count: ids.length })}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            {t("common.cancel")}
          </Button>
          <Button variant="destructive" disabled={mutation.isPending} onClick={() => void handlePurge()}>
            {t("questions.purge")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ExtraValue({ value }: { value: JsonValue }) {
  if (value === null) {
    return <span className="text-muted-foreground">null</span>;
  }
  if (typeof value === "boolean") {
    return <span>{value ? "true" : "false"}</span>;
  }
  if (Array.isArray(value)) {
    return (
      <ul className="list-disc space-y-0.5 pl-4">
        {value.map((item, i) => (
          <li key={i}>
            <ExtraValue value={item} />
          </li>
        ))}
      </ul>
    );
  }
  if (typeof value === "object") {
    return (
      <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 pl-2">
        {Object.entries(value).map(([key, v]) => (
          <Fragment key={key}>
            <dt className="text-muted-foreground">{key}</dt>
            <dd>
              <ExtraValue value={v} />
            </dd>
          </Fragment>
        ))}
      </dl>
    );
  }
  return <span>{String(value)}</span>;
}

function QuestionDetailContent({ data }: { data: GetQuestionResponse }) {
  const { t } = useI18n();
  const question = data.question;
  const report = data.report;
  const examRoom = data.examRoom;
  if (!question || !report || !examRoom) {
    return null;
  }
  const extraEntries = Object.entries(question.extra ?? {});
  const answerLabels = new Set(
    (question.answer ?? "")
      .split(/[\s,，、;；]+/)
      .map((s) => s.trim())
      .filter(Boolean),
  );

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="flex min-w-0 flex-col gap-4">
        <DetailPanel icon={<FileTextIcon />} title={t("questions.questionSection")}>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{questionTypeLabel(t, question.type)}</Badge>
            <Badge variant="outline">
              {t("questions.index")} {question.index ?? "—"}
            </Badge>
            <Badge variant="outline">
              {t("questions.score")} {question.score ?? "—"}
            </Badge>
            <Badge variant="outline">
              {t("questions.answer")} {question.answer ?? "—"}
            </Badge>
          </div>
          <p className="text-[15px] leading-relaxed font-medium whitespace-pre-wrap">{question.stem}</p>
          <p className="mt-4 mb-1.5 text-xs font-medium text-muted-foreground">
            {t("questions.optionsLabel")}
          </p>
          {question.options.length === 0 ? (
            <p className="text-muted-foreground">{t("common.noData")}</p>
          ) : (
            <ul className="space-y-1.5">
              {question.options.map((opt, i) => {
                const hit = answerLabels.has(opt.label);
                return (
                  <li
                    key={i}
                    className={cn(
                      "flex items-start gap-2.5 rounded-md border px-3 py-2",
                      hit ? "border-primary/40 bg-primary/5" : "bg-muted/30",
                    )}
                  >
                    <span
                      className={cn(
                        "mt-px inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
                        hit ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
                      )}
                    >
                      {opt.label}
                    </span>
                    <span className="min-w-0 flex-1 break-words">{opt.text}</span>
                    {hit && <CheckCircle2Icon className="mt-px size-4 shrink-0 text-primary" />}
                  </li>
                );
              })}
            </ul>
          )}
        </DetailPanel>

        <DetailPanel icon={<InfoIcon />} title={t("questions.extraSection")}>
          {extraEntries.length === 0 ? (
            <p className="text-muted-foreground">{t("questions.extraEmpty")}</p>
          ) : (
            <dl className="grid grid-cols-[minmax(6rem,auto)_1fr] gap-x-4 gap-y-2">
              {extraEntries.map(([key, value]) => (
                <DetailRow key={key} label={key}>
                  <ExtraValue value={value} />
                </DetailRow>
              ))}
            </dl>
          )}
        </DetailPanel>
      </div>

      <div className="flex min-w-0 flex-col gap-4">
        <DetailPanel icon={<ImageIcon />} title={t("questions.screenshotSection")}>
          <ScreenshotLightbox screenshot={report.screenshot} />
        </DetailPanel>

        <DetailPanel icon={<GlobeIcon />} title={t("questions.sourceSection")}>
          <dl className="grid grid-cols-[minmax(5rem,auto)_1fr] gap-x-4 gap-y-2">
            <DetailRow label={t("questions.pageTitle")}>{report.title || "—"}</DetailRow>
            <DetailRow label={t("questions.pageUrl")}>
              <a
                href={report.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex max-w-full items-center gap-1 text-primary underline-offset-4 hover:underline"
              >
                <span className="truncate">{report.url}</span>
                <ExternalLinkIcon className="size-3.5 shrink-0" />
              </a>
            </DetailRow>
            <DetailRow label={t("questions.isQuizPage")}>
              <Badge variant={report.isQuizPage ? "secondary" : "outline"}>{String(report.isQuizPage)}</Badge>
            </DetailRow>
            <DetailRow label={t("questions.reason")}>{report.reason || "—"}</DetailRow>
            <DetailRow label={t("questions.analysisTitle")}>{report.analysisTitle ?? "—"}</DetailRow>
            <DetailRow label={t("questions.reportId")}>{String(report.id)}</DetailRow>
            <DetailRow label={t("questions.questionCount")}>{String(report.questionCount)}</DetailRow>
            <DetailRow label={t("common.created")}>{new Date(report.createdAt).toLocaleString()}</DetailRow>
          </dl>
        </DetailPanel>

        <DetailPanel icon={<DoorOpenIcon />} title={t("questions.examRoomSection")}>
          <dl className="grid grid-cols-[minmax(5rem,auto)_1fr] gap-x-4 gap-y-2">
            <DetailRow label={t("common.name")}>{examRoom.name}</DetailRow>
          </dl>
        </DetailPanel>
      </div>
    </div>
  );
}

function QuestionDetailDialog({
  id,
  onOpenChange,
}: {
  id: bigint | null;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const { data, isPending } = useQuery(getQuestion, { id: id ?? 0n }, { enabled: !!id });

  return (
    <Dialog open={id != null} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] flex-col gap-0 overflow-hidden bg-card p-0 sm:max-w-5xl">
        <DialogHeader className="border-b px-6 py-4 pr-12">
          <DialogTitle>{t("questions.detailTitle")}</DialogTitle>
          <DialogDescription>
            {data?.question
              ? t("questions.detailSubtitle", {
                  id: String(data.question.id),
                  time: new Date(data.question.createdAt).toLocaleString(),
                })
              : "\u00a0"}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto bg-muted/30 px-6 py-5">
          {isPending || !data ? (
            <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
          ) : (
            <QuestionDetailContent data={data} />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
