import { useQuery } from "@connectrpc/connect-query";
import { Link } from "@tanstack/react-router";
import { DownloadIcon, PuzzleIcon, SparklesIcon } from "lucide-react";

import { BrowserMockup } from "@/components/landing/browser-mockup";
import { Button } from "@/components/ui/button";
import { getSiteSettings } from "@/gen/zerx/v1/site-SiteSettingsService_connectquery";
import { auth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";

// LandingHero is the above-the-fold value proposition: headline, subhead,
// two CTAs, and a pure-CSS illustration of the core "click to sync" loop.
// The secondary CTA downloads the admin-published plugin zip directly when
// one exists, otherwise it scrolls to the install guide.
export function LandingHero() {
  const { t } = useI18n();
  const isAuthed = auth.isAuthenticated();
  const plugin = useQuery(getSiteSettings, {}).data?.plugin;

  return (
    <section className="relative overflow-hidden">
      <div
        aria-hidden="true"
        className="absolute top-[-12rem] left-1/2 -z-10 h-[36rem] w-[36rem] -translate-x-1/2 rounded-full bg-primary/20 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="absolute top-24 right-[-8rem] -z-10 h-72 w-72 rounded-full bg-chart-3/20 blur-3xl"
      />

      <div className="mx-auto grid w-full max-w-6xl gap-12 px-4 pt-16 pb-20 md:px-6 md:pt-24 md:pb-28 lg:grid-cols-2 lg:items-center lg:gap-8">
        <div className="flex flex-col items-start gap-6">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
            <SparklesIcon className="size-3.5" />
            {t("landing.hero.badge")}
          </span>

          <h1 className="text-4xl leading-[1.1] font-bold tracking-tight text-foreground sm:text-5xl md:text-6xl">
            {t("landing.hero.title")}
          </h1>

          <p className="max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">
            {t("landing.hero.subtitle")}
          </p>

          <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
            <Button size="lg" asChild>
              <Link to={isAuthed ? "/app" : "/register"}>{t("landing.hero.ctaPrimary")}</Link>
            </Button>
            <Button size="lg" variant="outline" asChild>
              {plugin ? (
                <a href={plugin.downloadUrl} download>
                  <DownloadIcon />
                  {t("landing.hero.ctaDownload")}
                </a>
              ) : (
                <a href="#install">
                  <PuzzleIcon />
                  {t("landing.hero.ctaSecondary")}
                </a>
              )}
            </Button>
          </div>
        </div>

        <div className="lg:pl-6">
          <BrowserMockup />
        </div>
      </div>
    </section>
  );
}
