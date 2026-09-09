import { useQuery } from "@connectrpc/connect-query";
import { CheckIcon, DownloadIcon, MonitorCogIcon, PackageIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { getSiteSettings } from "@/gen/zerx/v1/site-SiteSettingsService_connectquery";
import { formatBytes } from "@/lib/bytes";
import { useI18n } from "@/lib/i18n";

// LandingInstall explains how to load the unpacked plugin in developer mode
// and offers the admin-published plugin zip when one exists.
export function LandingInstall() {
  const { t } = useI18n();
  const plugin = useQuery(getSiteSettings, {}).data?.plugin;

  const steps = [
    { icon: DownloadIcon, key: plugin ? "landing.install.step1Download" : "landing.install.step1" },
    { icon: MonitorCogIcon, key: "landing.install.step2" },
    { icon: CheckIcon, key: plugin ? "landing.install.step3Download" : "landing.install.step3" },
  ] as const;

  return (
    <section id="install" className="bg-muted/40 py-20">
      <div className="mx-auto grid w-full max-w-6xl gap-12 px-4 md:px-6 lg:grid-cols-[1.1fr_0.9fr] lg:items-start">
        <div>
          <h2 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
            {t("landing.install.title")}
          </h2>
          <p className="mt-3 max-w-lg text-muted-foreground">{t("landing.install.subtitle")}</p>

          <ol className="mt-8 space-y-5">
            {steps.map((step, index) => (
              <li key={step.key} className="flex items-start gap-3">
                <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">
                  {index + 1}
                </div>
                <p className="pt-1 text-sm leading-relaxed text-foreground">{t(step.key)}</p>
              </li>
            ))}
          </ol>
        </div>

        <div className="flex flex-col gap-4">
          {plugin ? (
            <Card className="gap-4 p-6">
              <p className="text-sm font-medium text-foreground">{t("landing.install.downloadLabel")}</p>
              <div className="flex items-center gap-3 rounded-lg border border-border bg-background px-3 py-2.5">
                <PackageIcon className="size-5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">
                    {plugin.version
                      ? t("landing.install.version", { version: plugin.version })
                      : plugin.fileName}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatBytes(plugin.size)}
                    {" · "}
                    {t("landing.install.updatedAt", {
                      date: new Date(plugin.uploadedAt).toLocaleDateString(),
                    })}
                  </p>
                </div>
                <Button size="sm" asChild>
                  <a href={plugin.downloadUrl} download>
                    <DownloadIcon />
                    {t("landing.install.download")}
                  </a>
                </Button>
              </div>
            </Card>
          ) : null}
        </div>
      </div>
    </section>
  );
}
