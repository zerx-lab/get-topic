import { useMutation, useQuery } from "@connectrpc/connect-query";
import { createFileRoute, Link, Outlet, redirect, useNavigate } from "@tanstack/react-router";
import { LogOutIcon, MenuIcon, ShieldIcon, UserIcon } from "lucide-react";

import { BrandLogo } from "@/components/brand-logo";
import { LanguageSwitcher } from "@/components/language-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { getMyWallet } from "@/gen/zerx/v1/billing-BillingService_connectquery";
import { logout, me } from "@/gen/zerx/v1/auth-AuthService_connectquery";
import { auth, getSessionId } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { formatCents } from "@/lib/money";
import { queryClient } from "@/lib/query-client";
import { SiteProvider, useSite } from "@/lib/site";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/app")({
  beforeLoad: ({ context, location }) => {
    if (!context.auth.isAuthenticated()) {
      throw redirect({ to: "/login", search: { redirect: location.href } });
    }
  },
  component: AppLayout,
});

function AppLayout() {
  return (
    <SiteProvider>
      <AppShell />
    </SiteProvider>
  );
}

const NAV_ITEMS = [
  { to: "/app" as const, label: "app.nav.overview", exact: true },
  { to: "/app/rooms" as const, label: "app.nav.rooms", exact: false },
  { to: "/app/live" as const, label: "app.nav.live", exact: false },
  { to: "/app/wallet" as const, label: "app.nav.wallet", exact: false },
];

function AppShell() {
  const { t } = useI18n();
  const site = useSite();

  return (
    <div className="min-h-svh bg-background">
      <header className="sticky top-0 z-40 border-b bg-card/80 backdrop-blur">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-4 px-4 md:px-6">
          <Link to="/app" className="flex shrink-0 items-center gap-2">
            {site.logo ? (
              <img src={site.logo} alt="" className="size-7 rounded object-contain" />
            ) : (
              <BrandLogo className="size-7" />
            )}
            <span className="hidden truncate font-semibold sm:inline">
              {site.name || t("app.name")}
            </span>
          </Link>

          <nav className="hidden items-center gap-1 md:flex">
            {NAV_ITEMS.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                activeOptions={{ exact: item.exact }}
                className="rounded-full px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                activeProps={{ className: "bg-primary/10 text-primary hover:bg-primary/10 hover:text-primary" }}
              >
                {t(item.label)}
              </Link>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-1">
            <BalancePill />
            <ThemeToggle />
            <LanguageSwitcher />
            <MobileNav />
            <UserMenu />
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl px-4 py-8 md:px-6">
        <Outlet />
      </main>
    </div>
  );
}

function BalancePill() {
  const { data } = useQuery(getMyWallet);
  if (!data) {
    return null;
  }
  const negative = data.balanceCents < 0n;
  return (
    <Link
      to="/app/wallet"
      className={cn(
        "hidden items-center rounded-full border px-3 py-1 text-sm font-medium tabular-nums transition-colors sm:inline-flex",
        negative
          ? "border-destructive/40 bg-destructive/10 text-destructive"
          : "border-border bg-card text-foreground hover:bg-accent",
      )}
    >
      {formatCents(data.balanceCents)}
    </Link>
  );
}

function MobileNav() {
  const { t } = useI18n();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="md:hidden" aria-label={t("app.nav.menu")}>
          <MenuIcon className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        {NAV_ITEMS.map((item) => (
          <DropdownMenuItem key={item.to} asChild>
            <Link to={item.to} activeOptions={{ exact: item.exact }}>
              {t(item.label)}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function UserMenu() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { data } = useQuery(me);
  const user = data?.user;
  const isAdmin = user?.roles.includes("admin") ?? false;
  const logoutMutation = useMutation(logout);

  const handleLogout = async () => {
    const sid = getSessionId();
    try {
      if (sid) {
        await logoutMutation.mutateAsync({});
      }
    } catch {
      // ignore: log out locally regardless.
    }
    auth.clearTokens();
    queryClient.clear();
    void navigate({ to: "/login" });
  };

  const initial = (user?.name || user?.email || "?").charAt(0).toUpperCase();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="gap-2 px-2">
          {user?.avatar ? (
            <img
              src={user.avatar}
              alt={user.name || user.email}
              className="size-7 rounded-full object-cover"
            />
          ) : (
            <span className="flex size-7 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
              {initial}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel>
          <div className="flex flex-col">
            <span className="truncate font-medium">{user?.name}</span>
            <span className="truncate text-xs font-normal text-muted-foreground">{user?.email}</span>
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/app/account">
            <UserIcon className="size-4" />
            {t("app.nav.account")}
          </Link>
        </DropdownMenuItem>
        {isAdmin && (
          <DropdownMenuItem asChild>
            <Link to="/dashboard">
              <ShieldIcon className="size-4" />
              {t("app.nav.adminConsole")}
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => void handleLogout()}>
          <LogOutIcon className="size-4" />
          {t("common.signOut")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
