import { useQuery } from "@connectrpc/connect-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowRightIcon,
  CheckIcon,
  CopyIcon,
  DoorOpenIcon,
  FileTextIcon,
  TriangleAlertIcon,
  WalletIcon,
} from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { me } from "@/gen/zerx/v1/auth-AuthService_connectquery";
import { getMyWallet } from "@/gen/zerx/v1/billing-BillingService_connectquery";
import { listExamRooms } from "@/gen/zerx/v1/exam-ExamRoomService_connectquery";
import { listQuestions } from "@/gen/zerx/v1/exam-QuestionService_connectquery";
import { copyText } from "@/lib/clipboard";
import { useI18n } from "@/lib/i18n";
import { formatCents } from "@/lib/money";

export const Route = createFileRoute("/app/")({ component: OverviewPage });

const RECENT_QUESTIONS_QUERY = {
  page: { page: 1, pageSize: 5 },
  examRoomId: 0n,
  keyword: "",
  type: "",
  sort: "latest" as const,
};

function OverviewPage() {
  const { t } = useI18n();
  const { data: meData } = useQuery(me);
  const wallet = useQuery(getMyWallet);
  const rooms = useQuery(listExamRooms, { page: { page: 1, pageSize: 100 }, keyword: "" });
  const recent = useQuery(listQuestions, RECENT_QUESTIONS_QUERY);

  const user = meData?.user;
  const roomList = rooms.data?.examRooms ?? [];
  const questionTotal = roomList.reduce((sum, r) => sum + r.questionCount, 0n);
  const lowBalance =
    wallet.data !== undefined && wallet.data.balanceCents < wallet.data.questionPriceCents;

  return (
    <div className="flex flex-col gap-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          {t("app.overview.greeting", { name: user?.name || user?.email || "" })}
        </h1>
        <p className="text-sm text-muted-foreground">{t("app.overview.subtitle")}</p>
      </div>

      {lowBalance && (
        <Card className="flex flex-row flex-wrap items-center gap-4 border-destructive/40 bg-destructive/5 p-4">
          <TriangleAlertIcon className="size-5 shrink-0 text-destructive" />
          <div className="flex-1">
            <p className="font-medium text-destructive">{t("app.overview.lowBalanceTitle")}</p>
            <p className="text-sm text-muted-foreground">{t("app.overview.lowBalanceDesc")}</p>
          </div>
          <Button asChild variant="destructive" size="sm">
            <Link to="/app/wallet">{t("app.overview.topUp")}</Link>
          </Button>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard
          icon={<WalletIcon className="size-5" />}
          title={t("app.overview.balanceTitle")}
          value={wallet.isPending ? "—" : formatCents(wallet.data?.balanceCents ?? 0n)}
          hint={
            wallet.isPending
              ? undefined
              : t("app.overview.priceHint", { price: formatCents(wallet.data?.questionPriceCents ?? 0n) })
          }
          negative={(wallet.data?.balanceCents ?? 0n) < 0n}
        />
        <StatCard
          icon={<DoorOpenIcon className="size-5" />}
          title={t("app.overview.roomsTitle")}
          value={rooms.isPending ? "—" : String(rooms.data?.total ?? 0)}
        />
        <StatCard
          icon={<FileTextIcon className="size-5" />}
          title={t("app.overview.questionsTitle")}
          value={rooms.isPending ? "—" : String(questionTotal)}
        />
      </div>

      <QuickStart />

      <RecentQuestions questions={recent.data?.questions ?? []} isPending={recent.isPending} />
    </div>
  );
}

function StatCard({
  icon,
  title,
  value,
  hint,
  negative,
}: {
  icon: React.ReactNode;
  title: string;
  value: string;
  hint?: string;
  negative?: boolean;
}) {
  return (
    <Card className="gap-2 p-6">
      <div className="flex items-center gap-2 text-muted-foreground">
        {icon}
        <span className="text-sm font-medium">{title}</span>
      </div>
      <p className={negative ? "text-3xl font-semibold tracking-tight text-destructive" : "text-3xl font-semibold tracking-tight"}>
        {value}
      </p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </Card>
  );
}

function QuickStart() {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const origin = typeof window !== "undefined" ? window.location.origin : "";

  const handleCopy = async () => {
    const ok = await copyText(origin);
    setCopied(ok);
    if (ok) setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Card className="p-6">
      <h2 className="mb-4 text-lg font-semibold">{t("app.overview.quickStartTitle")}</h2>
      <ol className="flex flex-col gap-4">
        <QuickStartStep index={1} title={t("app.overview.step1Title")} desc={t("app.overview.step1Desc")}>
          <div className="flex flex-wrap items-center gap-2">
            <code className="rounded-md border bg-muted px-2 py-1 text-sm">{origin}</code>
            <Button type="button" variant="outline" size="sm" onClick={() => void handleCopy()}>
              {copied ? <CheckIcon className="size-4" /> : <CopyIcon className="size-4" />}
              {t("app.overview.copySiteUrl")}
            </Button>
          </div>
        </QuickStartStep>
        <QuickStartStep index={2} title={t("app.overview.step2Title")} desc={t("app.overview.step2Desc")}>
          <Button asChild type="button" variant="outline" size="sm">
            <Link to="/app/rooms">
              {t("app.overview.step2Action")}
              <ArrowRightIcon className="size-4" />
            </Link>
          </Button>
        </QuickStartStep>
        <QuickStartStep index={3} title={t("app.overview.step3Title")} desc={t("app.overview.step3Desc")} />
      </ol>
    </Card>
  );
}

function QuickStartStep({
  index,
  title,
  desc,
  children,
}: {
  index: number;
  title: string;
  desc: string;
  children?: React.ReactNode;
}) {
  return (
    <li className="flex gap-4">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">
        {index}
      </span>
      <div className="flex-1 space-y-1.5 pt-0.5">
        <p className="font-medium">{title}</p>
        <p className="text-sm text-muted-foreground">{desc}</p>
        {children}
      </div>
    </li>
  );
}

function RecentQuestions({
  questions,
  isPending,
}: {
  questions: { id: bigint; examRoomId: bigint; examRoomName: string; type: string; stem: string; createdAt: string }[];
  isPending: boolean;
}) {
  const { t } = useI18n();

  return (
    <Card className="gap-4 p-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold">{t("app.overview.recentTitle")}</h2>
          <p className="text-sm text-muted-foreground">{t("app.overview.recentSubtitle")}</p>
        </div>
        <Link to="/app/rooms" className="text-sm font-medium text-primary hover:underline">
          {t("app.overview.viewAllRooms")}
        </Link>
      </div>

      {isPending ? (
        <p className="py-8 text-center text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : questions.length === 0 ? (
        <div className="flex flex-col items-center gap-1 py-8 text-center">
          <p className="font-medium">{t("app.overview.recentEmptyTitle")}</p>
          <p className="text-sm text-muted-foreground">{t("app.overview.recentEmptyDesc")}</p>
        </div>
      ) : (
        <div className="flex flex-col divide-y divide-border">
          {questions.map((q) => (
            <Link
              key={String(q.id)}
              to="/app/rooms/$id"
              params={{ id: String(q.examRoomId) }}
              className="flex items-center gap-3 py-3 first:pt-0 last:pb-0 hover:bg-accent/50"
            >
              <Badge variant="outline" className="shrink-0">
                {t(`questions.type.${q.type}`)}
              </Badge>
              <span className="min-w-0 flex-1 truncate text-sm">{q.stem}</span>
              <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">
                {q.examRoomName || t("app.overview.unnamedRoom")}
              </span>
              <span className="hidden shrink-0 text-xs text-muted-foreground md:inline">
                {new Date(q.createdAt).toLocaleString()}
              </span>
            </Link>
          ))}
        </div>
      )}
    </Card>
  );
}
