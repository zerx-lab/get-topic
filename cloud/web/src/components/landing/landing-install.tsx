import { CheckIcon, CopyIcon, DownloadIcon, ExternalLinkIcon, MonitorCogIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { copyText } from "@/lib/clipboard";
import { useI18n } from "@/lib/i18n";

const REPO_URL = "https://github.com/zerx-lab/get-topic";

const steps = [
  { icon: DownloadIcon, key: "landing.install.step1" },
  { icon: MonitorCogIcon, key: "landing.install.step2" },
  { icon: CheckIcon, key: "landing.install.step3" },
] as const;

// LandingInstall explains how to load the unpacked plugin in developer mode
// and surfaces this site's origin so the visitor can paste it straight into
// the plugin's settings page.
export function LandingInstall() {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const origin = typeof window !== "undefined" ? window.location.origin : "";

  const handleCopy = async () => {
    const ok = await copyText(origin);
    if (ok) {
      setCopied(true);
      toast.success(t("landing.install.copied"));
      window.setTimeout(() => setCopied(false), 2000);
    } else {
      toast.error(t("landing.install.copyFailed"));
    }
  };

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

          <Button variant="outline" className="mt-8" asChild>
            <a href={REPO_URL} target="_blank" rel="noreferrer">
              <ExternalLinkIcon />
              {t("landing.install.repoCta")}
            </a>
          </Button>
        </div>

        <Card className="gap-4 p-6">
          <p className="text-sm font-medium text-foreground">{t("landing.install.addressLabel")}</p>
          <div className="flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-2.5">
            <code className="flex-1 truncate text-sm text-foreground">{origin}</code>
            <Button
              type="button"
              size="sm"
              variant={copied ? "outline" : "secondary"}
              onClick={handleCopy}
            >
              {copied ? <CheckIcon /> : <CopyIcon />}
              {copied ? t("landing.install.copied") : t("landing.install.copy")}
            </Button>
          </div>
        </Card>
      </div>
    </section>
  );
}
