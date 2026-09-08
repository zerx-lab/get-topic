import { useQuery } from "@connectrpc/connect-query";
import { Link } from "@tanstack/react-router";

import { BrandLogo } from "@/components/brand-logo";
import { getSiteSettings } from "@/gen/zerx/v1/site-SiteSettingsService_connectquery";
import { auth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";

// LandingFooter closes out the marketing page with the brand mark and quick
// links into the authenticated surfaces.
export function LandingFooter() {
  const { t } = useI18n();
  const siteQuery = useQuery(getSiteSettings, {});
  const siteName = siteQuery.data?.name || t("landing.nav.brandFallback");
  const isAuthed = auth.isAuthenticated();
  const year = new Date().getFullYear();

  return (
    <footer className="border-t border-border">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-10 md:flex-row md:items-center md:justify-between md:px-6">
        <div className="flex items-center gap-2">
          <BrandLogo className="size-6" />
          <div>
            <p className="text-sm font-semibold text-foreground">{siteName}</p>
            <p className="text-xs text-muted-foreground">{t("landing.footer.tagline")}</p>
          </div>
        </div>

        <nav className="flex items-center gap-6 text-sm text-muted-foreground">
          {isAuthed ? (
            <Link to="/app" className="transition-colors hover:text-foreground">
              {t("landing.footer.workspace")}
            </Link>
          ) : (
            <>
              <Link to="/login" className="transition-colors hover:text-foreground">
                {t("landing.footer.login")}
              </Link>
              <Link to="/register" className="transition-colors hover:text-foreground">
                {t("landing.footer.register")}
              </Link>
            </>
          )}
        </nav>

        <p className="text-xs text-muted-foreground">
          {t("landing.footer.rights", { year })}
        </p>
      </div>
    </footer>
  );
}
