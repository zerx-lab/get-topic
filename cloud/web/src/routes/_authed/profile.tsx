import { useQuery } from "@connectrpc/connect-query";
import { createFileRoute } from "@tanstack/react-router";

import { ChangePasswordForm, ProfileForm, TwoFactorSection } from "@/components/account/account-forms";
import { me } from "@/gen/zerx/v1/auth-AuthService_connectquery";
import { useI18n } from "@/lib/i18n";

export const Route = createFileRoute("/_authed/profile")({
  component: ProfilePage,
});

function ProfilePage() {
  const { t } = useI18n();
  const { data: meData, isPending } = useQuery(me);
  const user = meData?.user;

  return (
    <div className="flex h-full min-h-0 flex-col gap-6 overflow-auto">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t("profile.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("profile.subtitle")}</p>
      </div>

      {isPending || !user ? null : (
        <>
          <ProfileForm user={user} />
          <ChangePasswordForm />
          <TwoFactorSection totpEnabled={user.totpEnabled} />
        </>
      )}
    </div>
  );
}
