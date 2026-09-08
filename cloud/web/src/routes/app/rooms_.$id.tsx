import { ConnectError } from "@connectrpc/connect";
import { createConnectQueryKey, useMutation, useQuery } from "@connectrpc/connect-query";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowLeftIcon,
  CopyIcon,
  DoorOpenIcon,
  ExternalLinkIcon,
  RadioIcon,
  SearchIcon,
  Trash2Icon,
} from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";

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
import type { Question } from "@/gen/zerx/v1/exam_pb";
import { listExamRooms } from "@/gen/zerx/v1/exam-ExamRoomService_connectquery";
import { deleteQuestion, listQuestions } from "@/gen/zerx/v1/exam-QuestionService_connectquery";
import { copyText } from "@/lib/clipboard";
import { useI18n, type TranslateFn } from "@/lib/i18n";
import { formatQuestionText } from "@/lib/question-text";

export const Route = createFileRoute("/app/rooms_/$id")({ component: RoomDetailPage });

const PAGE_SIZE = 12;
const QUESTION_TYPES = ["single", "multiple", "judge", "fill", "short", "unknown"] as const;
const ALL_TYPES = "_all";

function errMsg(err: unknown, fallback: string) {
  return err instanceof ConnectError ? err.message : fallback;
}

function questionTypeLabel(t: TranslateFn, type: string) {
  return t(`questions.type.${type}`);
}

function RoomDetailPage() {
  const { t } = useI18n();
  const { id } = Route.useParams();
  const roomId = /^\d+$/.test(id) ? BigInt(id) : null;

  const { data: roomsData, isPending: roomsPending } = useQuery(listExamRooms, {
    page: { page: 1, pageSize: 100 },
    keyword: "",
  });
  const room = roomsData?.examRooms.find((r) => r.id === roomId);

  if (roomsPending) {
    return <p className="py-16 text-center text-sm text-muted-foreground">{t("common.loading")}</p>;
  }

  if (!roomId || !room) {
    return (
      <Card className="flex flex-col items-center gap-3 py-16 text-center">
        <DoorOpenIcon className="size-10 text-muted-foreground" />
        <p className="text-lg font-medium">{t("app.roomDetail.notFoundTitle")}</p>
        <p className="max-w-sm text-sm text-muted-foreground">{t("app.roomDetail.notFoundDesc")}</p>
        <Button asChild variant="outline">
          <Link to="/app/rooms">{t("app.roomDetail.backToRooms")}</Link>
        </Button>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link
          to="/app/rooms"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeftIcon className="size-3.5" />
          {t("app.roomDetail.back")}
        </Link>
      </div>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <DoorOpenIcon className="size-6 text-primary" />
            <h1 className="text-2xl font-semibold tracking-tight">{room.name}</h1>
            <Badge variant={room.status ? "default" : "secondary"}>
              {room.status ? t("common.enabled") : t("common.disabled")}
            </Badge>
          </div>
          {room.description && <p className="text-sm text-muted-foreground">{room.description}</p>}
          <p className="text-xs text-muted-foreground">
            {String(room.questionCount)} {t("examRooms.questionCount")} ·{" "}
            {t("common.created")} {new Date(room.createdAt).toLocaleString()}
          </p>
        </div>
        <Button asChild>
          <Link to="/app/live" search={{ room: String(room.id) }}>
            <RadioIcon className="size-4" />
            {t("app.roomDetail.liveAssist")}
          </Link>
        </Button>
      </div>

      <QuestionList examRoomId={roomId} />
    </div>
  );
}

function useInvalidateRoomQuestions() {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({
      queryKey: createConnectQueryKey({ schema: listQuestions, cardinality: "finite" }),
    });
}

function QuestionList({ examRoomId }: { examRoomId: bigint }) {
  const { t } = useI18n();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [keywordInput, setKeywordInput] = useState("");
  const [keyword, setKeyword] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [sort, setSort] = useState<"latest" | "index">("latest");

  const { data, isPending } = useQuery(listQuestions, {
    page: { page, pageSize },
    examRoomId,
    keyword,
    type: typeFilter,
    sort,
  });
  const questions = data?.questions ?? [];
  const total = data ? Number(data.total) : 0;

  const applySearch = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setKeyword(keywordInput.trim());
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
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
      </div>

      {isPending ? (
        <p className="py-16 text-center text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : questions.length === 0 ? (
        <Card className="flex flex-col items-center gap-2 py-16 text-center">
          <p className="font-medium">{t("app.roomDetail.emptyTitle")}</p>
          <p className="max-w-sm text-sm text-muted-foreground">{t("app.roomDetail.emptyDesc")}</p>
        </Card>
      ) : (
        <div className="flex flex-col gap-3">
          {questions.map((q) => (
            <QuestionCard key={String(q.id)} question={q} />
          ))}
        </div>
      )}

      <Pagination page={page} pageSize={pageSize} total={total} onChange={(p, ps) => { setPage(p); setPageSize(ps); }} />
    </div>
  );
}

function QuestionCard({ question }: { question: Question }) {
  const { t } = useI18n();
  const invalidate = useInvalidateRoomQuestions();
  const deleteMutation = useMutation(deleteQuestion);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const handleCopy = async () => {
    const ok = await copyText(formatQuestionText(question, t));
    if (ok) toast.success(t("app.common.copiedToast"));
    else toast.error(t("app.common.copyFailedToast"));
  };

  const handleDelete = async () => {
    try {
      await deleteMutation.mutateAsync({ id: question.id });
      toast.success(t("app.roomDetail.deletedToast"));
      await invalidate();
      setDeleteOpen(false);
    } catch (err) {
      toast.error(errMsg(err, t("register.failed")));
    }
  };

  return (
    <Card className="gap-3 p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <Badge variant="outline">{questionTypeLabel(t, question.type)}</Badge>
          {question.index != null && (
            <span className="text-sm text-muted-foreground">#{question.index}</span>
          )}
        </div>
        <div className="flex shrink-0 gap-1">
          <Button variant="ghost" size="sm" onClick={() => void handleCopy()}>
            <CopyIcon className="size-4" />
            {t("app.roomDetail.copy")}
          </Button>
          <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
            <DialogTrigger asChild>
              <Button variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10 hover:text-destructive">
                <Trash2Icon className="size-4" />
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{t("app.roomDetail.deleteTitle")}</DialogTitle>
                <DialogDescription>{t("app.roomDetail.deleteDesc")}</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="outline" onClick={() => setDeleteOpen(false)}>
                  {t("common.cancel")}
                </Button>
                <Button variant="destructive" disabled={deleteMutation.isPending} onClick={() => void handleDelete()}>
                  {t("common.delete")}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      <p className="font-medium">{question.stem}</p>

      {question.options.length > 0 ? (
        <div className="flex flex-col gap-1 text-sm text-muted-foreground">
          {question.options.map((opt, i) => (
            <span key={i}>
              {opt.label ? `${opt.label}. ` : ""}
              {opt.text}
            </span>
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground italic">{t("app.roomDetail.noOptions")}</p>
      )}

      {question.pageTitle && (
        <a
          href={question.pageUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-primary"
        >
          <ExternalLinkIcon className="size-3" />
          <span className="truncate">{question.pageTitle}</span>
        </a>
      )}
    </Card>
  );
}
