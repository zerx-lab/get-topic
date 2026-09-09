import { Code, ConnectError } from "@connectrpc/connect";
import { createConnectQueryKey, useMutation, useQuery } from "@connectrpc/connect-query";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  ArrowRightToLineIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  ExternalLinkIcon,
  ImageIcon,
  ListOrderedIcon,
  Maximize2Icon,
  Minimize2Icon,
  SendIcon,
  Trash2Icon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Can } from "@/components/can";
import { DetailPanel } from "@/components/detail-panel";
import { ScreenshotLightbox } from "@/components/screenshot-lightbox";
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
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { Question, Report } from "@/gen/zerx/v1/exam_pb";
import { listExamRooms } from "@/gen/zerx/v1/exam-ExamRoomService_connectquery";
import { listUsers } from "@/gen/zerx/v1/user-UserService_connectquery";
import {
  getLiveSession,
  listLiveSessions,
  sendLiveNav,
  setLiveAnswer,
  setLiveAssisting,
  deleteLiveSession,
} from "@/gen/zerx/v1/live-LiveService_connectquery";
import type { LiveSession } from "@/gen/zerx/v1/live_pb";
import { copyImage, copyText } from "@/lib/clipboard";
import { useI18n } from "@/lib/i18n";
import { usePermissions } from "@/lib/permissions";
import { formatQuestionOptions, formatQuestionText, formatQuestionsPage, getQuestionImages } from "@/lib/question-text";
import { cn } from "@/lib/utils";

// Sync intervals: the plugin heartbeats every 3s (see live.proto), so the
// connections list polls at the same cadence; the detail panel (current
// report + answers + pending nav ack) polls faster so an operator sees
// fresh state and pending navigation clears promptly.
const SESSION_LIST_INTERVAL_MS = 3000;
const SESSION_DETAIL_INTERVAL_MS = 1500;

export interface LiveSearch {
  owner?: string;
  room?: string;
  session?: string;
}

// parseLiveSearch is shared by every route that mounts LiveWorkspace (the
// admin console's /_authed/live and the self-serve /app/live) so the search
// contract stays identical across both.
export function parseLiveSearch(search: Record<string, unknown>): LiveSearch {
  const result: LiveSearch = {};
  if (typeof search.owner === "string" && search.owner) result.owner = search.owner;
  if (typeof search.room === "string" && search.room) result.room = search.room;
  if (typeof search.session === "string" && search.session) result.session = search.session;
  return result;
}

function errMsg(err: unknown, fallback: string) {
  return err instanceof ConnectError ? err.message : fallback;
}

function parsePositiveBigInt(value: string | undefined): bigint | null {
  if (!value) return null;
  try {
    const n = BigInt(value);
    return n > 0n ? n : null;
  } catch {
    return null;
  }
}

// relativeTime formats an RFC3339 timestamp as a localized "N minutes ago"
// string via Intl.RelativeTimeFormat, so no locale strings live in source.
function relativeTime(iso: string, locale: string): string {
  if (!iso) return "—";
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return "—";
  const diffSec = Math.round((ms - Date.now()) / 1000);
  const rtf = new Intl.RelativeTimeFormat(locale === "zh" ? "zh-CN" : "en", { numeric: "auto" });
  const abs = Math.abs(diffSec);
  if (abs < 60) return rtf.format(diffSec, "second");
  const diffMin = Math.round(diffSec / 60);
  if (Math.abs(diffMin) < 60) return rtf.format(diffMin, "minute");
  const diffHour = Math.round(diffMin / 60);
  if (Math.abs(diffHour) < 24) return rtf.format(diffHour, "hour");
  const diffDay = Math.round(diffHour / 24);
  return rtf.format(diffDay, "day");
}

function useInvalidateLive() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({
      queryKey: createConnectQueryKey({ schema: listLiveSessions, cardinality: "finite" }),
    });
    void queryClient.invalidateQueries({
      queryKey: createConnectQueryKey({ schema: getLiveSession, cardinality: "finite" }),
    });
  };
}

// LiveWorkspace renders the full connections + answering UI. It reads/writes
// `room`/`session` from the current route's search params via the
// non-strict useSearch/useNavigate hooks, so the same component mounts under
// both /_authed/live (admin console) and /app/live (self-serve workspace)
// without depending on either route's generated Route object.
export function LiveWorkspace() {
  const { t } = useI18n();
  const { roles } = usePermissions();
  const isAdmin = roles.includes("admin");
  const rawSearch = useSearch({ strict: false });
  const search: LiveSearch = { owner: rawSearch.owner, room: rawSearch.room, session: rawSearch.session };
  const navigate = useNavigate();

  // Admin sees every user's rooms, so an owner filter narrows the room list;
  // ListUsers is admin-gated by Casbin, so it is only issued for admins.
  const { data: usersData } = useQuery(
    listUsers,
    { page: { page: 1, pageSize: 100 }, keyword: "" },
    { enabled: isAdmin },
  );
  const users = usersData?.users ?? [];
  const ownerId = isAdmin ? parsePositiveBigInt(search.owner) : null;

  const { data: roomsData } = useQuery(listExamRooms, {
    page: { page: 1, pageSize: 100 },
    keyword: "",
    ownerId: ownerId ?? 0n,
  });
  const rooms = roomsData?.examRooms ?? [];

  const roomFromSearch = parsePositiveBigInt(search.room);
  const roomValid = roomFromSearch != null && rooms.some((r) => r.id === roomFromSearch);
  const selectedRoomId = roomValid ? roomFromSearch : (rooms[0]?.id ?? null);

  // Once rooms load, persist the effective room (either the valid URL value
  // or the default first room) back into the URL so the selection survives
  // a refresh / can be shared as a link.
  useEffect(() => {
    if (selectedRoomId == null) return;
    if (search.room !== String(selectedRoomId)) {
      void navigate({
        to: ".",
        search: (prev) => ({ ...prev, room: String(selectedRoomId) }),
        replace: true,
      });
    }
  }, [selectedRoomId, search.room, navigate]);

  const sessionId = parsePositiveBigInt(search.session);

  const selectOwner = (value: string) => {
    void navigate({
      to: ".",
      search: () => (value === "0" ? {} : { owner: value }),
      replace: true,
    });
  };

  const selectRoom = (value: string) => {
    void navigate({ to: ".", search: (prev) => ({ owner: prev.owner, room: value }), replace: true });
  };

  const selectSession = (id: bigint) => {
    void navigate({
      to: ".",
      search: (prev) => ({ ...prev, session: String(id) }),
      replace: true,
    });
  };
  const clearSession = () => {
    void navigate({ to: ".", search: (prev) => ({ ...prev, session: undefined }), replace: true });
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">{t("live.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("live.subtitle")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin ? (
            <>
              <Label htmlFor="live-owner" className="text-sm text-muted-foreground">
                {t("live.ownerLabel")}
              </Label>
              <Select value={ownerId != null ? String(ownerId) : "0"} onValueChange={selectOwner}>
                <SelectTrigger id="live-owner" className="w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">{t("live.ownerAll")}</SelectItem>
                  {users.map((u) => (
                    <SelectItem key={String(u.id)} value={String(u.id)}>
                      {u.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </>
          ) : null}
          <Label htmlFor="live-room" className="text-sm text-muted-foreground">
            {t("live.roomLabel")}
          </Label>
          <Select value={selectedRoomId != null ? String(selectedRoomId) : ""} onValueChange={selectRoom}>
            <SelectTrigger id="live-room" className="w-56">
              <SelectValue placeholder={t("live.roomPlaceholder")} />
            </SelectTrigger>
            <SelectContent>
              {rooms.length === 0 ? (
                <p className="px-2 py-6 text-center text-sm text-muted-foreground">{t("live.roomEmpty")}</p>
              ) : (
                rooms.map((r) => (
                  <SelectItem key={String(r.id)} value={String(r.id)}>
                    {isAdmin && r.ownerName && ownerId == null ? `${r.name} · ${r.ownerName}` : r.name}
                  </SelectItem>
                ))
              )}
            </SelectContent>
          </Select>
        </div>
      </div>

      {rooms.length === 0 ? (
        <Card className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">
          {t("live.noRooms")}
        </Card>
      ) : (
        <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
          <ConnectionsPanel
            examRoomId={selectedRoomId}
            selectedSessionId={sessionId}
            onSelect={selectSession}
            onDeleted={clearSession}
          />
          <SessionDetailPanel sessionId={sessionId} />
        </div>
      )}
    </div>
  );
}

function ConnectionsPanel({
  examRoomId,
  selectedSessionId,
  onSelect,
  onDeleted,
}: {
  examRoomId: bigint | null;
  selectedSessionId: bigint | null;
  onSelect: (id: bigint) => void;
  onDeleted: () => void;
}) {
  const { t } = useI18n();
  const { data, isPending } = useQuery(
    listLiveSessions,
    { examRoomId: examRoomId ?? 0n },
    { enabled: examRoomId != null, refetchInterval: SESSION_LIST_INTERVAL_MS },
  );
  const sessions = data?.sessions ?? [];

  return (
    <Card className="flex min-h-0 flex-col gap-0 overflow-hidden py-0">
      <header className="flex items-center justify-between border-b bg-card px-4 py-3">
        <h2 className="text-sm font-semibold">{t("live.connectionsTitle")}</h2>
        <span className="text-xs text-muted-foreground">{t("common.total", { count: sessions.length })}</span>
      </header>
      <div className="min-h-0 flex-1 divide-y overflow-y-auto">
        {isPending ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">{t("common.loading")}</p>
        ) : sessions.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">{t("live.connectionsEmpty")}</p>
        ) : (
          sessions.map((session) => (
            <SessionRow
              key={String(session.id)}
              session={session}
              selected={selectedSessionId === session.id}
              onSelect={() => onSelect(session.id)}
              onDeleted={onDeleted}
            />
          ))
        )}
      </div>
    </Card>
  );
}

function SessionRow({
  session,
  selected,
  onSelect,
  onDeleted,
}: {
  session: LiveSession;
  selected: boolean;
  onSelect: () => void;
  onDeleted: () => void;
}) {
  const { t, locale } = useI18n();
  const invalidate = useInvalidateLive();
  const mutation = useMutation(setLiveAssisting);
  const deletion = useMutation(deleteLiveSession);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const toggleAssisting = async (next: boolean) => {
    try {
      await mutation.mutateAsync({ sessionId: session.id, assisting: next });
      invalidate();
      toast.success(next ? t("live.startedToast") : t("live.stoppedToast"));
    } catch (err) {
      toast.error(errMsg(err, t("register.failed")));
    }
  };

  const remove = async () => {
    try {
      await deletion.mutateAsync({ sessionId: session.id });
      setDeleteOpen(false);
      if (selected) onDeleted();
      invalidate();
      toast.success(t("live.deletedToast"));
    } catch (err) {
      toast.error(errMsg(err, t("register.failed")));
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
      className={cn(
        "flex cursor-pointer flex-col gap-1 px-4 py-3 text-left transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none",
        selected && "bg-accent",
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span
          className={cn(
            "size-2 shrink-0 rounded-full",
            session.online ? "bg-chart-2" : "bg-muted-foreground/40",
          )}
          title={session.online ? t("live.online") : t("live.offline")}
        />
        <span className="min-w-0 flex-1 truncate text-sm font-medium">
          {session.clientLabel || t("live.unnamedClient")}
        </span>
        {session.assisting && (
          <Badge variant="default" className="shrink-0">
            {t("live.assisting")}
          </Badge>
        )}
      </div>
      <p className="truncate text-xs text-muted-foreground">{session.pageTitle || t("live.noPageTitle")}</p>
      {session.pageUrl && <p className="truncate text-[11px] text-muted-foreground/80">{session.pageUrl}</p>}
      <div className="flex items-center justify-between gap-2 pt-1">
        <span className="text-[11px] text-muted-foreground">
          {t("live.lastSeen", { time: relativeTime(session.lastSeenAt, locale) })}
        </span>
        <Can code="live:answer">
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant={session.assisting ? "outline" : "secondary"}
              size="xs"
              disabled={mutation.isPending}
              onClick={(e) => {
                e.stopPropagation();
                void toggleAssisting(!session.assisting);
              }}
            >
              {session.assisting ? t("live.stopAssisting") : t("live.startAssisting")}
            </Button>
            <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
              <DialogTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  aria-label={t("live.deleteSession")}
                  title={t("live.deleteSession")}
                  disabled={deletion.isPending}
                  onClick={(e) => e.stopPropagation()}
                >
                  <Trash2Icon className="size-3.5" />
                </Button>
              </DialogTrigger>
              {/* Portal 内的 React 事件仍沿组件树冒泡到行的 onClick/onKeyDown，会误触选中。 */}
              <DialogContent onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                <DialogHeader>
                  <DialogTitle>{t("live.deleteSession")}</DialogTitle>
                  <DialogDescription>{t("live.deleteConfirm")}</DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setDeleteOpen(false)}>
                    {t("common.cancel")}
                  </Button>
                  <Button variant="destructive" disabled={deletion.isPending} onClick={() => void remove()}>
                    {t("common.delete")}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </div>
        </Can>
      </div>
    </div>
  );
}

function SessionDetailPanel({ sessionId }: { sessionId: bigint | null }) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const [maximized, setMaximized] = useState(false);
  const { data, isPending, error } = useQuery(
    getLiveSession,
    { sessionId: sessionId ?? 0n },
    { enabled: sessionId != null, refetchInterval: SESSION_DETAIL_INTERVAL_MS },
  );

  // Esc exits the maximized view (browser-window "fullscreen", not the Fullscreen API).
  useEffect(() => {
    if (!maximized) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMaximized(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [maximized]);

  // The session may have been closed/expired server-side; drop the stale
  // selection from the URL rather than showing a permanent error state.
  useEffect(() => {
    if (error instanceof ConnectError && error.code === Code.NotFound) {
      void navigate({ to: ".", search: (prev) => ({ ...prev, session: undefined }), replace: true });
    }
  }, [error, navigate]);

  if (sessionId == null) {
    return (
      <Card className="flex min-h-0 flex-1 items-center justify-center p-8 text-center text-sm text-muted-foreground">
        {t("live.selectPrompt")}
      </Card>
    );
  }

  if (isPending || !data?.session) {
    return (
      <Card className="flex min-h-0 flex-1 items-center justify-center p-8 text-sm text-muted-foreground">
        {t("common.loading")}
      </Card>
    );
  }

  const { session, report, questions } = data;

  const handleCopyPage = async () => {
    const title = report?.analysisTitle || report?.title || session.pageTitle || "";
    const url = report?.url || session.pageUrl;
    const capturedAt = report?.createdAt ? new Date(report.createdAt).toLocaleString(locale) : "";
    const ok = await copyText(formatQuestionsPage(questions, { title, url, capturedAt }, t));
    if (ok) toast.success(t("live.copy.copiedToast"));
    else toast.error(t("live.copy.copyFailedToast"));
  };

  const handleCopyScreenshot = async () => {
    const url = report?.screenshot?.url;
    if (!url) return;
    const result = await copyImage(url);
    if (result === "image") toast.success(t("live.copy.copiedToast"));
    else if (result === "text") toast.info(t("live.copy.copiedImageAsTextToast"));
    else toast.error(t("live.copy.copyFailedToast"));
  };

  return (
    <Card
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-0 overflow-hidden py-0",
        maximized && "fixed inset-0 z-50 rounded-none border-0",
      )}
    >
      <header className="flex flex-wrap items-center gap-3 border-b bg-card px-4 py-3">
        <span
          className={cn(
            "size-2 shrink-0 rounded-full",
            session.online ? "bg-chart-2" : "bg-muted-foreground/40",
          )}
          title={session.online ? t("live.online") : t("live.offline")}
        />
        <span className="text-sm font-semibold">{session.clientLabel || t("live.unnamedClient")}</span>
        {session.assisting && <Badge>{t("live.assisting")}</Badge>}
        <div className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted-foreground">
          <span className="min-w-0 truncate">{session.pageTitle || t("live.noPageTitle")}</span>
          {session.pageUrl && (
            <a
              href={session.pageUrl}
              target="_blank"
              rel="noreferrer"
              title={t("live.openPage")}
              className="inline-flex shrink-0 items-center text-primary hover:underline"
            >
              <ExternalLinkIcon className="size-3.5" />
            </a>
          )}
        </div>
        {report && (
          <span className="shrink-0 text-xs text-muted-foreground">
            {t("live.reportUpdatedAt", { time: relativeTime(report.createdAt, locale) })}
          </span>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={maximized ? t("live.restore") : t("live.maximize")}
          title={maximized ? t("live.restore") : t("live.maximize")}
          onClick={() => setMaximized((v) => !v)}
        >
          {maximized ? <Minimize2Icon className="size-4" /> : <Maximize2Icon className="size-4" />}
        </Button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto bg-muted/30 px-4 py-4">
        {!report ? (
          <p className="text-sm text-muted-foreground">{t("live.noReport")}</p>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <LiveNavToolbar session={session} report={report} />
              <div className="flex items-center gap-1.5">
                <Button type="button" variant="outline" size="xs" onClick={() => void handleCopyPage()}>
                  <CopyIcon />
                  {t("live.copy.copyPage")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={!report.screenshot?.url}
                  onClick={() => void handleCopyScreenshot()}
                >
                  <ImageIcon />
                  {t("live.copy.copyScreenshot")}
                </Button>
              </div>
            </div>

            {!session.assisting && (
              <p className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
                {t("live.needAssistingHint")}
              </p>
            )}

            {/* Questions take the main column; the screenshot sits beside them on
                wide screens (sticky so it stays visible while scrolling a long
                question list) and above them on narrow ones. Without a
                screenshot the questions span the full width. */}
            <div
              className={cn(
                "grid gap-4",
                report.screenshot?.url && "xl:grid-cols-[minmax(0,1fr)_minmax(320px,38%)]",
              )}
            >
              <div className="order-2 min-w-0 space-y-3 xl:order-1">
                {questions.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t("live.noReport")}</p>
                ) : (
                  questions.map((question) => (
                    <QuestionCard key={String(question.id)} question={question} assisting={session.assisting} />
                  ))
                )}
              </div>
              {report.screenshot?.url && (
                <div className="order-1 min-w-0 self-start xl:sticky xl:top-0 xl:order-2">
                  <DetailPanel icon={<ImageIcon />} title={t("questions.screenshotSection")}>
                    <ScreenshotLightbox screenshot={report.screenshot} thumbnailClassName="max-h-64 xl:max-h-[70vh]" />
                  </DetailPanel>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}

// LiveNavToolbar queues a next/prev/jump command for the plugin. Buttons are
// gated by the report's advertised navigation controls (has_next/has_prev/
// jump_indexes) and disabled entirely while a command is pending ack, so an
// operator can't queue a second command before the plugin executes the
// first (SendLiveNav overwrites any unacknowledged command anyway).
//
// Jumping is only possible when the AI extracted the page's answer-sheet
// index list (jump_indexes): without it the plugin has no DOM ref to click,
// so the jump input stays visible but disabled with an explanatory tooltip,
// and a typed target is only accepted if it is in that list.
function LiveNavToolbar({ session, report }: { session: LiveSession; report: Report }) {
  const { t } = useI18n();
  const invalidate = useInvalidateLive();
  const mutation = useMutation(sendLiveNav);
  const [jumpValue, setJumpValue] = useState("");
  // The jump grid can be 100+ buttons; keep it folded so questions stay in view.
  const [showJumps, setShowJumps] = useState(false);

  const pending = session.pendingNav;
  const jumpIndexes = report.navigation?.jumpIndexes ?? [];
  const hasJumps = jumpIndexes.length > 0;
  const hasNext = report.navigation?.hasNext ?? false;
  const hasPrev = report.navigation?.hasPrev ?? false;
  const jumpTarget = Number(jumpValue);
  const locked = !session.assisting || pending != null || mutation.isPending;

  const send = async (kind: "next" | "prev" | "jump", index = 0) => {
    try {
      await mutation.mutateAsync({ sessionId: session.id, kind, index });
      invalidate();
      toast.success(t("live.nav.sentToast"));
      if (kind === "jump") setJumpValue("");
    } catch (err) {
      toast.error(errMsg(err, t("register.failed")));
    }
  };

  const pendingCommand = !pending
    ? null
    : pending.kind === "jump"
      ? t("live.nav.kindJump", { index: pending.index })
      : pending.kind === "prev"
        ? t("live.nav.kindPrev")
        : t("live.nav.kindNext");

  const canJump = !locked && hasJumps && jumpIndexes.includes(jumpTarget);
  const jumpInvalid = hasJumps && jumpValue !== "" && !jumpIndexes.includes(jumpTarget);
  const jumpTitle = !hasJumps
    ? t("live.nav.noJumps")
    : jumpInvalid
      ? t("live.nav.jumpNotInList")
      : t("live.nav.jumpButton");

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Can code="live:answer">
          <Button
            type="button"
            variant="outline"
            size="icon-xs"
            aria-label={t("live.nav.prev")}
            title={t("live.nav.prev")}
            disabled={locked || !hasPrev}
            onClick={() => void send("prev")}
          >
            <ChevronLeftIcon />
          </Button>
        </Can>
        <Can code="live:answer">
          <Button
            type="button"
            variant="outline"
            size="icon-xs"
            aria-label={t("live.nav.next")}
            title={t("live.nav.next")}
            disabled={locked || !hasNext}
            onClick={() => void send("next")}
          >
            <ChevronRightIcon />
          </Button>
        </Can>
        <Can code="live:answer">
          <div className="flex items-center gap-1" title={jumpTitle}>
            <Input
              type="number"
              inputMode="numeric"
              value={jumpValue}
              onChange={(e) => setJumpValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && canJump) void send("jump", jumpTarget);
              }}
              placeholder={t("live.nav.jumpPlaceholder")}
              aria-label={t("live.nav.jumpButton")}
              aria-invalid={jumpInvalid || undefined}
              disabled={locked || !hasJumps}
              className="h-6 w-16 px-2 text-xs"
            />
            <Button
              type="button"
              variant="outline"
              size="icon-xs"
              aria-label={t("live.nav.jumpButton")}
              disabled={!canJump}
              onClick={() => void send("jump", jumpTarget)}
            >
              <ArrowRightToLineIcon />
            </Button>
          </div>
        </Can>
        {hasJumps && (
          <button
            type="button"
            onClick={() => setShowJumps((v) => !v)}
            className="inline-flex items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <ListOrderedIcon className="size-3.5" />
            {t("live.nav.showJumps", { count: jumpIndexes.length })}
            <ChevronDownIcon className={cn("size-3.5 transition-transform", showJumps && "rotate-180")} />
          </button>
        )}
        {pendingCommand && (
          <span className="text-xs text-muted-foreground">{t("live.nav.pendingHint", { command: pendingCommand })}</span>
        )}
      </div>
      {showJumps && hasJumps && (
        <div className="flex flex-wrap gap-1">
          {jumpIndexes.map((idx) => (
            <button
              key={idx}
              type="button"
              disabled={locked}
              onClick={() => void send("jump", idx)}
              className="inline-flex size-6 items-center justify-center rounded-md border text-[11px] transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-60"
            >
              {idx}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function QuestionCard({ question, assisting }: { question: Question; assisting: boolean }) {
  const { t, locale } = useI18n();
  const invalidate = useInvalidateLive();
  const mutation = useMutation(setLiveAnswer);
  // Keyed by question.id at the call site: a report switch always yields a
  // fresh set of question ids, so React remounts this component and reruns
  // these initializers; polling within the same report keeps the same id and
  // therefore preserves in-progress edits.
  const [answer, setAnswer] = useState(question.remoteAnswer ?? "");
  const [note, setNote] = useState(question.remoteNote ?? "");

  const userAnswerLabels = new Set(
    (question.userAnswer ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
  const selectedLabels = new Set(
    answer
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
  const isMultiple = question.type === "multiple";
  const isChoice = question.options.length > 0;

  const toggleOption = (label: string) => {
    setAnswer((prev) => {
      const set = new Set(
        prev
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      );
      if (set.has(label)) set.delete(label);
      else set.add(label);
      return question.options
        .filter((o) => set.has(o.label))
        .map((o) => o.label)
        .join(",");
    });
  };

  const send = async () => {
    try {
      await mutation.mutateAsync({ questionId: question.id, answer, note });
      invalidate();
      toast.success(t("live.answerSentToast"));
    } catch (err) {
      toast.error(errMsg(err, t("register.failed")));
    }
  };

  const images = getQuestionImages(question);

  const copyQuestionPart = async (part: "all" | "stem" | "options") => {
    const text =
      part === "all" ? formatQuestionText(question, t) : part === "stem" ? question.stem : formatQuestionOptions(question, t);
    const ok = await copyText(text);
    if (ok) toast.success(t("live.copy.copiedToast"));
    else toast.error(t("live.copy.copyFailedToast"));
  };

  const copyQuestionImage = async (index: number) => {
    const url = images[index];
    if (!url) return;
    const result = await copyImage(url);
    if (result === "image") toast.success(t("live.copy.copiedToast"));
    else if (result === "text") toast.info(t("live.copy.copiedImageAsTextToast"));
    else toast.error(t("live.copy.copyFailedToast"));
  };

  return (
    <div className="space-y-3 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">
          {t("questions.index")} {question.index ?? "—"}
        </Badge>
        <Badge variant="secondary">{t(`questions.type.${question.type}`)}</Badge>
        <Badge variant="outline">
          {t("questions.score")} {question.score ?? "—"}
        </Badge>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="ml-auto"
          onClick={() => void copyQuestionPart("all")}
        >
          <CopyIcon />
          {t("live.copy.copyAll")}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="xs" className="px-1.5">
              <ChevronDownIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => void copyQuestionPart("stem")}>{t("live.copy.copyStem")}</DropdownMenuItem>
            <DropdownMenuItem onClick={() => void copyQuestionPart("options")}>
              {t("live.copy.copyOptions")}
            </DropdownMenuItem>
            {images.length > 0 && <DropdownMenuSeparator />}
            {images.length === 1 && (
              <DropdownMenuItem onClick={() => void copyQuestionImage(0)}>{t("live.copy.copyImage")}</DropdownMenuItem>
            )}
            {images.length > 1 &&
              images.map((_, i) => (
                <DropdownMenuItem key={i} onClick={() => void copyQuestionImage(i)}>
                  {t("live.copy.copyImageNth", { n: i + 1 })}
                </DropdownMenuItem>
              ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <p className="text-[15px] leading-relaxed font-medium whitespace-pre-wrap">{question.stem}</p>

      <div>
        <p className="mb-1.5 text-xs font-medium text-muted-foreground">{t("live.userAnswerLabel")}</p>
        {isChoice ? (
          <ul className="space-y-1.5">
            {question.options.map((opt) => {
              const hit = userAnswerLabels.has(opt.label);
              return (
                <li
                  key={opt.label}
                  className={cn(
                    "flex items-start gap-2.5 rounded-md border px-3 py-2 text-sm",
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
        ) : (
          <p className="text-sm whitespace-pre-wrap">
            {question.userAnswer || <span className="text-muted-foreground">{t("live.userAnswerEmpty")}</span>}
          </p>
        )}
      </div>

      <p className="text-xs text-muted-foreground">
        {t("live.remoteAnswerSent")}: {question.remoteAnswer || t("live.remoteAnswerNone")}
        {question.remoteAnsweredAt
          ? ` · ${t("live.answeredAt", { time: relativeTime(question.remoteAnsweredAt, locale) })}`
          : ""}
        {question.remoteNote ? ` · ${t("live.remoteNoteSent")}: ${question.remoteNote}` : ""}
      </p>

      <fieldset disabled={!assisting} className="space-y-2 border-t pt-3 disabled:opacity-60">
        <p className="text-xs font-medium text-muted-foreground">{t("live.remoteAnswerLabel")}</p>

        {isChoice ? (
          isMultiple ? (
            <div className="flex flex-wrap gap-2">
              {question.options.map((opt) => {
                const selected = selectedLabels.has(opt.label);
                return (
                  <button
                    key={opt.label}
                    type="button"
                    disabled={!assisting}
                    onClick={() => toggleOption(opt.label)}
                    className={cn(
                      "flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs transition-colors disabled:cursor-not-allowed",
                      selected ? "border-primary bg-primary/10 text-primary" : "hover:bg-accent",
                    )}
                  >
                    <span
                      className={cn(
                        "inline-flex size-4 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold",
                        selected ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
                      )}
                    >
                      {opt.label}
                    </span>
                    <span className="max-w-40 truncate">{opt.text}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <RadioGroup
              value={answer}
              onValueChange={setAnswer}
              disabled={!assisting}
              className="flex flex-wrap gap-3"
            >
              {question.options.map((opt) => (
                <label
                  key={opt.label}
                  className={cn(
                    "flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs",
                    answer === opt.label ? "border-primary bg-primary/10" : "hover:bg-accent",
                    !assisting && "cursor-not-allowed opacity-60",
                  )}
                >
                  <RadioGroupItem value={opt.label} />
                  <span className="max-w-40 truncate">
                    {opt.label}. {opt.text}
                  </span>
                </label>
              ))}
            </RadioGroup>
          )
        ) : (
          <Textarea value={answer} onChange={(e) => setAnswer(e.target.value)} disabled={!assisting} rows={3} />
        )}

        <Input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={t("live.remoteNotePlaceholder")}
          disabled={!assisting}
        />

        <div className="flex items-center gap-2">
          <Can code="live:answer">
            <Button type="button" size="sm" disabled={!assisting || mutation.isPending} onClick={() => void send()}>
              <SendIcon />
              {t("live.sendAnswer")}
            </Button>
          </Can>
          <Button type="button" variant="ghost" size="sm" disabled={!assisting} onClick={() => setAnswer("")}>
            {t("live.clearDraft")}
          </Button>
        </div>
      </fieldset>
    </div>
  );
}
