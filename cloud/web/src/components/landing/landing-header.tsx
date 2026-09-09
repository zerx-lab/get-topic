import { useQuery } from "@connectrpc/connect-query";
import { Link } from "@tanstack/react-router";
import { LayoutDashboardIcon, MenuIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { BrandLogo } from "@/components/brand-logo";
import { LanguageSwitcher } from "@/components/language-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { me } from "@/gen/zerx/v1/auth-AuthService_connectquery";
import { getSiteSettings } from "@/gen/zerx/v1/site-SiteSettingsService_connectquery";
import { auth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";

const navLinks = [
  { href: "#features", key: "landing.nav.features" },
  { href: "#demo", key: "landing.nav.demo" },
  { href: "#how-it-works", key: "landing.nav.howItWorks" },
  { href: "#pricing", key: "landing.nav.pricing" },
  { href: "#install", key: "landing.nav.install" },
  { href: "#faq", key: "landing.nav.faq" },
] as const;

// LandingHeader is the public marketing site's top bar: brand, in-page
// section anchors, and auth-aware actions (sign in/register for guests,
// workspace/console shortcuts for signed-in users). It never redirects —
// unlike the authed shell, an anonymous visitor is a fully supported state.
export function LandingHeader() {
  const { t } = useI18n();
  const [mobileOpen, setMobileOpen] = useState(false);
  const isAuthed = auth.isAuthenticated();

  const siteQuery = useQuery(getSiteSettings, {});
  const meQuery = useQuery(me, undefined, { enabled: isAuthed });

  const siteName = siteQuery.data?.name || t("landing.nav.brandFallback");
  const siteLogo = siteQuery.data?.logo;
  const registerOpen = siteQuery.data?.registerOpen ?? false;
  const isAdmin = meQuery.data?.user?.roles.includes("admin") ?? false;

  return (
    <header className="sticky top-0 z-40 border-b border-border/60 bg-background/80 backdrop-blur-md">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between px-4 md:px-6">
        <Link to="/" className="flex shrink-0 items-center gap-2">
          {siteLogo ? (
            <img src={siteLogo} alt="" className="size-8 rounded-lg object-contain" />
          ) : (
            <BrandLogo />
          )}
          <span className="truncate text-lg font-semibold tracking-tight text-foreground">
            {siteName}
          </span>
        </Link>

        <nav className="hidden items-center gap-6 text-sm font-medium text-muted-foreground lg:flex">
          {navLinks.map((link) => (
            <a key={link.href} href={link.href} className="transition-colors hover:text-foreground">
              {t(link.key)}
            </a>
          ))}
        </nav>

        <div className="hidden items-center gap-2 md:flex">
          <LanguageSwitcher />
          <ThemeToggle />
          {isAuthed ? (
            <>
              {isAdmin && (
                <Button variant="outline" asChild>
                  <Link to="/dashboard">
                    <LayoutDashboardIcon />
                    {t("landing.nav.console")}
                  </Link>
                </Button>
              )}
              <Button asChild>
                <Link to="/app">{t("landing.nav.workspace")}</Link>
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" asChild>
                <Link to="/login">{t("landing.nav.login")}</Link>
              </Button>
              {registerOpen && (
                <Button asChild>
                  <Link to="/register">{t("landing.nav.register")}</Link>
                </Button>
              )}
            </>
          )}
        </div>

        <button
          type="button"
          className="inline-flex size-9 items-center justify-center rounded-md text-foreground md:hidden"
          aria-label={mobileOpen ? t("landing.nav.menuClose") : t("landing.nav.menuOpen")}
          aria-expanded={mobileOpen}
          onClick={() => setMobileOpen((open) => !open)}
        >
          {mobileOpen ? <XIcon className="size-5" /> : <MenuIcon className="size-5" />}
        </button>
      </div>

      {mobileOpen && (
        <div className="border-t border-border md:hidden">
          <div className="mx-auto flex max-w-6xl flex-col gap-1 px-4 py-3">
            {navLinks.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={() => setMobileOpen(false)}
                className="rounded-md px-2 py-2.5 text-sm font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                {t(link.key)}
              </a>
            ))}
            <div className="my-2 flex items-center gap-2 px-2">
              <LanguageSwitcher />
              <ThemeToggle />
            </div>
            <div className="flex flex-col gap-2 px-2 pb-1">
              {isAuthed ? (
                <>
                  {isAdmin && (
                    <Button variant="outline" asChild>
                      <Link to="/dashboard">{t("landing.nav.console")}</Link>
                    </Button>
                  )}
                  <Button asChild>
                    <Link to="/app">{t("landing.nav.workspace")}</Link>
                  </Button>
                </>
              ) : (
                <>
                  <Button variant="outline" asChild>
                    <Link to="/login">{t("landing.nav.login")}</Link>
                  </Button>
                  {registerOpen && (
                    <Button asChild>
                      <Link to="/register">{t("landing.nav.register")}</Link>
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
