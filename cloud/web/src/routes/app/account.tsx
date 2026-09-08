import { ConnectError } from "@connectrpc/connect";
import { createConnectQueryKey, useMutation, useQuery } from "@connectrpc/connect-query";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { toast } from "sonner";

import { ChangePasswordForm, ProfileForm, TwoFactorSection } from "@/components/account/account-forms";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  listSessions,
  me,
  revokeSession,
} from "@/gen/zerx/v1/auth-AuthService_connectquery";
import type { User } from "@/gen/zerx/v1/user_pb";
import { getSessionId } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";

export const Route = createFileRoute("/app/account")({ component: AppAccountPage });

function errMsg(err: unknown, fallback: string) {
  return err instanceof ConnectError ? err.message : fallback;
}

function AppAccountPage() {
  const { t } = useI18n();
  const { data: meData, isPending } = useQuery(me);
  const user = meData?.user;

  return (
    <div className="flex flex-col gap-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t("appTools.account.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("appTools.account.subtitle")}</p>
      </div>

      {isPending || !user ? null : (
        <>
          <ProfileHeaderCard user={user} />

          <Tabs defaultValue="profile" className="gap-6">
            <TabsList>
              <TabsTrigger value="profile">{t("appTools.account.tabs.profile")}</TabsTrigger>
              <TabsTrigger value="security">{t("appTools.account.tabs.security")}</TabsTrigger>
              <TabsTrigger value="sessions">{t("appTools.account.tabs.sessions")}</TabsTrigger>
            </TabsList>
            <TabsContent value="profile" className="flex flex-col gap-6">
              <ProfileForm user={user} />
            </TabsContent>
            <TabsContent value="security" className="flex flex-col gap-6">
              <ChangePasswordForm />
              <TwoFactorSection totpEnabled={user.totpEnabled} />
            </TabsContent>
            <TabsContent value="sessions">
              <SessionsPanel />
            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  );
}

function ProfileHeaderCard({ user }: { user: User }) {
  const displayName = user.nickname || user.name;
  const initial = (displayName || user.email || "?").charAt(0).toUpperCase();

  return (
    <Card className="flex flex-row flex-wrap items-center gap-4 p-6">
      {user.avatar ? (
        <img src={user.avatar} alt={displayName} className="size-16 rounded-full border object-cover" />
      ) : (
        <span className="flex size-16 items-center justify-center rounded-full bg-primary text-xl font-semibold text-primary-foreground">
          {initial}
        </span>
      )}
      <div>
        <p className="text-lg font-semibold">{displayName}</p>
        <p className="text-sm text-muted-foreground">{user.email}</p>
      </div>
    </Card>
  );
}

function useInvalidateSessions() {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({
      queryKey: createConnectQueryKey({ schema: listSessions, cardinality: "finite" }),
    });
}

function SessionsPanel() {
  const { t } = useI18n();
  const invalidate = useInvalidateSessions();
  const { data, isPending } = useQuery(listSessions, { userId: 0n });
  const sessions = data?.sessions ?? [];
  const currentSessionId = getSessionId();

  const revoke = useMutation(revokeSession, {
    onSuccess: () => {
      toast.success(t("appTools.account.revokedToast"));
      void invalidate();
    },
    onError: (err) => {
      toast.error(errMsg(err, t("appTools.account.revokedToast")));
    },
  });

  return (
    <Card className="overflow-hidden py-0">
      <div className="border-b bg-card px-4 py-3">
        <h2 className="text-sm font-medium">{t("appTools.account.sessionsTitle")}</h2>
        <p className="text-xs text-muted-foreground">{t("appTools.account.sessionsSubtitle")}</p>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("sessionPage.ip")}</TableHead>
            <TableHead>{t("sessionPage.device")}</TableHead>
            <TableHead>{t("common.created")}</TableHead>
            <TableHead>{t("sessionPage.lastSeen")}</TableHead>
            <TableHead className="text-right">{t("common.actions")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {isPending ? (
            <TableRow>
              <TableCell colSpan={5} className="h-24 text-center text-muted-foreground">
                {t("common.loading")}
              </TableCell>
            </TableRow>
          ) : sessions.length === 0 ? (
            <TableRow>
              <TableCell colSpan={5} className="h-24 text-center text-muted-foreground">
                {t("appTools.account.sessionsEmpty")}
              </TableCell>
            </TableRow>
          ) : (
            sessions.map((session) => {
              const isCurrent = currentSessionId !== null && session.id === currentSessionId;
              return (
                <TableRow key={session.id}>
                  <TableCell>{session.ip}</TableCell>
                  <TableCell className="max-w-xs truncate text-muted-foreground">
                    {session.userAgent}
                    {isCurrent && (
                      <Badge variant="secondary" className="ml-2 text-xs">
                        {t("common.current")}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    {session.createdAt ? new Date(session.createdAt).toLocaleString() : "—"}
                  </TableCell>
                  <TableCell>
                    {session.lastSeenAt ? new Date(session.lastSeenAt).toLocaleString() : "—"}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      variant="destructive"
                      size="sm"
                      disabled={revoke.isPending}
                      onClick={() => revoke.mutate({ id: session.id })}
                    >
                      {t("appTools.account.revoke")}
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })
          )}
        </TableBody>
      </Table>
    </Card>
  );
}
